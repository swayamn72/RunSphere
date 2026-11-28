import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  AuthResponseSchema,
  ErrorResponseSchema,
  EmailVerificationCompleteRequestSchema,
  EmailVerificationRequestResponseSchema,
  LoginRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  type EmailVerificationCompleteRequest,
  type LoginRequest,
  type RefreshRequest,
  type RegisterRequest
} from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import {
  isAdult,
  isHomeArea,
  kolkataDate,
  LEGAL_POLICY_VERSION,
  normalizeUsername,
  usernameProblem,
  USERNAME_PROBLEM_MESSAGE
} from '@runsphere/domain';
import {
  hashPassword,
  issueSession,
  revokeSession,
  rotateSession,
  verifyAccessToken,
  verifyPassword
} from './auth.js';
import { loadRestrictions } from './sanction-guard.js';

const genericAuthError = { message: 'Invalid sign-in details' };

/**
 * A real argon2id hash of a random secret nobody knows, made once per process
 * with the same parameters as account hashes. Login verifies against it when
 * the address is unknown, so both paths cost the same.
 */
let dummyHash: Promise<string> | undefined;
const dummyPasswordHash = (): Promise<string> =>
  (dummyHash ??= hashPassword(randomBytes(32).toString('base64url')));
const emailVerificationLifetime = '24 hours';

const authRateLimit = new Map<string, { attempts: number; resetAt: number }>();

/**
 * Maximum number of entries the in-memory rate-limit map may hold. When this
 * limit is reached, all expired entries are purged first. If it is still
 * exceeded, the oldest entries are evicted to prevent unbounded growth under
 * credential-stuffing attacks.
 */
const AUTH_RATE_LIMIT_MAX_ENTRIES = 10_000;

const evictStaleEntries = () => {
  const now = Date.now();
  for (const [key, entry] of authRateLimit) {
    if (entry.resetAt <= now) authRateLimit.delete(key);
  }
  // If still over limit after expiry sweep, drop oldest entries.
  if (authRateLimit.size > AUTH_RATE_LIMIT_MAX_ENTRIES) {
    const excess = authRateLimit.size - AUTH_RATE_LIMIT_MAX_ENTRIES;
    let removed = 0;
    for (const key of authRateLimit.keys()) {
      if (removed >= excess) break;
      authRateLimit.delete(key);
      removed += 1;
    }
  }
};

export const allowAuthAttempt = (key: string) => {
  const now = Date.now();
  const current = authRateLimit.get(key);
  if (!current || current.resetAt <= now) {
    if (authRateLimit.size >= AUTH_RATE_LIMIT_MAX_ENTRIES) evictStaleEntries();
    authRateLimit.set(key, { attempts: 1, resetAt: now + 60_000 });
    return true;
  }
  if (current.attempts >= 10) return false;
  current.attempts += 1;
  return true;
};

/**
 * Failed sign-ins allowed per account in `ACCOUNT_LOGIN_WINDOW_MS`, from any
 * address (B31). The per-address limit alone let a guesser who rotates
 * addresses try one account without end. Only failures count, so a runner
 * who signs in correctly is never held back by their own sign-ins, and it is
 * keyed by the account itself where one matched, so trying the email and then
 * the username doesn't double the guesses. Someone hammering an account can
 * hold its owner off for the rest of the window, which is the usual trade for
 * this kind of limit; the owner can still reset their password.
 */
export const ACCOUNT_LOGIN_FAILURE_LIMIT = 20;
export const ACCOUNT_LOGIN_WINDOW_MS = 15 * 60_000;

export const accountLoginLimited = (key: string, now = Date.now()): boolean => {
  const current = authRateLimit.get(key);
  return Boolean(
    current && current.resetAt > now && current.attempts >= ACCOUNT_LOGIN_FAILURE_LIMIT
  );
};

export const recordFailedLogin = (key: string, now = Date.now()): void => {
  const current = authRateLimit.get(key);
  if (!current || current.resetAt <= now) {
    if (authRateLimit.size >= AUTH_RATE_LIMIT_MAX_ENTRIES) evictStaleEntries();
    authRateLimit.set(key, { attempts: 1, resetAt: now + ACCOUNT_LOGIN_WINDOW_MS });
    return;
  }
  current.attempts += 1;
};

const audit = async (
  database: Database,
  accountId: string,
  eventType: string,
  resourceType: string,
  resourceId?: string,
  metadata: Record<string, unknown> = {}
) =>
  database.query(
    `INSERT INTO privacy_audit_events (account_id, actor_account_id, event_type, resource_type, resource_id, metadata)
     VALUES ($1, $1, $2, $3, $4, $5)`,
    [accountId, eventType, resourceType, resourceId ?? null, JSON.stringify(metadata)]
  );

export const accountIdFrom = (request: FastifyRequest, secret: string) => {
  const value = request.headers.authorization;
  return value?.startsWith('Bearer ') ? verifyAccessToken(value.slice(7), secret) : undefined;
};

export const requireAccount = (
  request: FastifyRequest,
  reply: { code(status: number): { send(value: unknown): unknown } },
  secret: string
) => {
  const accountId = accountIdFrom(request, secret);
  if (!accountId) {
    reply.code(401).send({ message: 'Unauthorized' });
    return undefined;
  }
  return accountId;
};

export { audit };

export interface AuthRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}

export const registerAuthRoutes = ({ routes, database, authSecret }: AuthRouteDeps) => {
  routes.post<{ Body: RegisterRequest }>(
    '/v1/auth/register',
    {
      schema: {
        tags: ['auth'],
        body: RegisterRequestSchema,
        response: { 201: AuthResponseSchema, 400: ErrorResponseSchema, 409: ErrorResponseSchema }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      if (!allowAuthAttempt(`register:${request.ip}`))
        return reply.code(429).send({ message: 'Too many attempts' });
      // ADR-0014: a date of birth is the 18+ check. It is checked here and
      // then dropped: only the fact that one was given is stored (migration
      // 052, DPDP data minimisation).
      const { dateOfBirth } = request.body;
      if (!isAdult(dateOfBirth, kolkataDate(new Date())))
        return reply.code(400).send({ message: 'You need to be 18 or older to use TURFR.' });
      const username =
        request.body.username === undefined ? undefined : normalizeUsername(request.body.username);
      if (username !== undefined) {
        const problem = usernameProblem(username);
        if (problem) return reply.code(400).send({ message: USERNAME_PROBLEM_MESSAGE[problem] });
      }
      const homeArea = request.body.homeArea;
      if (homeArea !== undefined && !isHomeArea(homeArea))
        return reply.code(400).send({ message: 'Pick your area from the list.' });

      const passwordHash = await hashPassword(request.body.password);
      try {
        const id = await withTransaction(database, async (client) => {
          const account = await client.query<{ id: string }>(
            `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version,
               username, age_checked_by_birth_date, home_area)
             VALUES ($1, $2, now(), $3,
               COALESCE($4, 'runner_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
               $5, $6)
             RETURNING id`,
            [
              request.body.email.trim().toLowerCase(),
              passwordHash,
              LEGAL_POLICY_VERSION,
              username ?? null,
              true,
              homeArea ?? null
            ]
          );
          const created = account.rows[0]!.id;
          // The server's version, not the client's: the sign-up screen links
          // to the live legal pages, which always show this text, and a
          // client-supplied string could name text that never existed.
          await client.query(
            'INSERT INTO consent_history (account_id, consent_type, granted, policy_version) VALUES ($1, $2, true, $3)',
            [created, 'age_assertion', LEGAL_POLICY_VERSION]
          );
          // New sign-ups get ADR-0014's defaults; the onboarding screen shows
          // and saves the choice.
          await client.query(
            'INSERT INTO privacy_settings (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING',
            [created]
          );
          // A profile from the start, named after the username until the runner
          // picks a display name, so lists that join profiles always include them.
          await client.query(
            `INSERT INTO profiles (account_id, display_name, cosmetic)
             SELECT id, username, '{"avatarKey":"default"}'::jsonb FROM accounts WHERE id = $1
             ON CONFLICT (account_id) DO NOTHING`,
            [created]
          );
          return created;
        });
        return reply.code(201).send(await issueSession(database, id, authSecret));
      } catch (error) {
        const failure = error as { code?: string; constraint?: string };
        if (failure.code === '23505' && failure.constraint === 'accounts_username_unique')
          return reply.code(409).send({ message: 'That username is taken. Try another.' });
        if (failure.code === '23505')
          return reply.code(409).send({ message: 'Account could not be created' });
        throw error;
      }
    }
  );

  routes.post(
    '/v1/account/email-verification',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          202: EmailVerificationRequestResponseSchema,
          401: ErrorResponseSchema,
          429: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      if (!allowAuthAttempt(`email-verification:${accountId}`))
        return reply.code(429).send({ message: 'Too many attempts' });
      const verification = await database.query<{ token: string }>(
        `INSERT INTO email_verification_tokens (account_id, token_hash, expires_at)
         SELECT id, encode(digest($2, 'sha256'), 'hex'), now() + $3::interval
         FROM accounts WHERE id = $1 AND deleted_at IS NULL
         RETURNING $2 AS token`,
        [accountId, randomBytes(32).toString('base64url'), emailVerificationLifetime]
      );
      if (!verification.rows[0]) return reply.code(401).send({ message: 'Unauthorized' });
      // The delivery provider consumes this opaque token; it is deliberately not included in API responses.
      await audit(database, accountId, 'email_verification.requested', 'account', accountId);
      return reply.code(202).send({ status: 'requested' });
    }
  );

  routes.post<{ Body: EmailVerificationCompleteRequest }>(
    '/v1/account/email-verification/complete',
    {
      schema: {
        body: EmailVerificationCompleteRequestSchema,
        response: { 204: { type: 'null' }, 400: ErrorResponseSchema, 503: ErrorResponseSchema }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const completed = await database.query<{ account_id: string }>(
        `UPDATE email_verification_tokens token SET consumed_at = now()
         FROM accounts account
         WHERE token.account_id = account.id AND token.token_hash = encode(digest($1, 'sha256'), 'hex')
           AND token.consumed_at IS NULL AND token.expires_at > now() AND account.deleted_at IS NULL
         RETURNING token.account_id`,
        [request.body.token]
      );
      const accountId = completed.rows[0]?.account_id;
      if (!accountId)
        return reply.code(400).send({ message: 'Invalid or expired verification token' });
      await database.query(
        `UPDATE accounts SET email_verified_at = now(), email_verification_status = 'verified',
           trust_established_at = coalesce(trust_established_at, now()), updated_at = now()
         WHERE id = $1`,
        [accountId]
      );
      await audit(database, accountId, 'email_verification.completed', 'account', accountId);
      return reply.code(204).send();
    }
  );

  routes.post<{ Body: LoginRequest }>(
    '/v1/auth/login',
    {
      schema: {
        tags: ['auth'],
        body: LoginRequestSchema,
        response: {
          200: AuthResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const body = request.body;
      const byEmail = 'email' in body;
      const identifier = byEmail
        ? body.email.trim().toLowerCase()
        : normalizeUsername(body.username);
      if (!allowAuthAttempt(`login:${request.ip}:${identifier}`))
        return reply.code(429).send({ message: 'Too many attempts' });
      const accounts = await database.query<{ id: string; password_hash: string }>(
        // An account whose erasure has been requested is already gone as far
        // as sign-in is concerned (ADR-0012): it answers exactly like an
        // unknown address rather than resurrecting a session.
        `SELECT id, password_hash FROM accounts
         WHERE lower(${byEmail ? 'email' : 'username'}) = lower($1)
           AND deleted_at IS NULL AND deletion_requested_at IS NULL`,
        [identifier]
      );
      // Unknown identifiers are limited by the identifier, so a 429 here says
      // nothing about whether an account exists.
      const accountKey = `login-account:${accounts.rows[0]?.id ?? identifier}`;
      if (accountLoginLimited(accountKey))
        return reply.code(429).send({ message: 'Too many attempts' });
      // An unknown address still pays for one argon2 verification, so the
      // response time does not reveal which addresses have accounts (R6).
      const passwordMatches = accounts.rows[0]
        ? await verifyPassword(accounts.rows[0].password_hash, request.body.password)
        : (await verifyPassword(await dummyPasswordHash(), request.body.password), false);
      if (!accounts.rows[0] || !passwordMatches) {
        recordFailedLogin(accountKey);
        return reply.code(401).send(genericAuthError);
      }
      // A suspended account is told why, and only after its password checked
      // out: answering before that would turn sign-in into a way to test
      // whether somebody else has been suspended.
      const restrictions = await loadRestrictions(database, accounts.rows[0].id);
      if (restrictions.signInBlocked)
        return reply.code(403).send({
          message:
            restrictions.statement ??
            'This account is suspended. Contact support if you believe that is wrong.'
        });
      return issueSession(database, accounts.rows[0].id, authSecret);
    }
  );

  routes.post<{ Body: RefreshRequest }>(
    '/v1/auth/refresh',
    {
      schema: {
        tags: ['auth'],
        body: RefreshRequestSchema,
        response: {
          200: AuthResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const session = await rotateSession(database, request.body.refreshToken, authSecret);
      if (!session) return reply.code(401).send({ message: 'Invalid refresh token' });
      // Refresh is checked too, so a suspension applied mid-session takes
      // effect at the next rotation rather than waiting for a sign-out. The
      // account is read back out of the token just minted rather than
      // widening `rotateSession`'s return shape for one caller.
      const rotatedAccountId = verifyAccessToken(session.accessToken, authSecret);
      const refreshed = rotatedAccountId
        ? await loadRestrictions(database, rotatedAccountId)
        : { sharingPaused: false, signInBlocked: false, statement: undefined };
      if (refreshed.signInBlocked) {
        await revokeSession(database, request.body.refreshToken);
        return reply.code(403).send({
          message:
            refreshed.statement ??
            'This account is suspended. Contact support if you believe that is wrong.'
        });
      }
      return session;
    }
  );

  routes.post<{ Body: RefreshRequest }>(
    '/v1/auth/logout',
    {
      schema: {
        tags: ['auth'],
        body: RefreshRequestSchema,
        response: { 204: { type: 'null' }, 503: ErrorResponseSchema }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      await revokeSession(database, request.body.refreshToken);
      return reply.code(204).send();
    }
  );
};
