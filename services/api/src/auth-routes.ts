import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  AuthResponseSchema,
  ErrorResponseSchema,
  EmailVerificationCompleteRequestSchema,
  GoogleSignInNeedsDetailsSchema,
  GoogleSignInRequestSchema,
  EmailVerificationRequestResponseSchema,
  LoginRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  type EmailVerificationCompleteRequest,
  type GoogleSignInRequest,
  type LoginRequest,
  type RefreshRequest,
  type RegisterRequest
} from '@runsphere/contracts';
import { sha256, withTransaction, type Database } from '@runsphere/db';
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
import type { GoogleIdTokenVerifier } from './google-id-token.js';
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

/**
 * Links of one kind an account may have waiting at once. Each request sends an
 * email, and the per-minute limit alone let anyone who knows an address fill
 * its inbox all day. Past this nothing more is sent and the answer is the
 * same, so the limit says nothing about the account. Only unused links from the
 * last hour count, so neither somebody hitting it on purpose nor an hour of
 * failed email keeps the owner out for longer than that. Requests at the same
 * instant can go slightly over, which the per-minute limit bounds.
 */
export const MAX_LIVE_EMAIL_LINKS = 5;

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

/** Attempts per key per minute unless a route asks for another limit. */
export const AUTH_ATTEMPTS_PER_MINUTE = 10;

/**
 * Sign-ups and Google sign-ins per address per minute. Higher than the
 * default because many phones share one address here: mobile carriers put
 * whole neighbourhoods behind carrier-grade NAT, and a run club signing up on
 * one Wi-Fi at a launch event would otherwise be turned away.
 */
export const SIGN_UP_ATTEMPTS_PER_MINUTE = 30;

export const allowAuthAttempt = (key: string, limit = AUTH_ATTEMPTS_PER_MINUTE) => {
  const now = Date.now();
  const current = authRateLimit.get(key);
  if (!current || current.resetAt <= now) {
    if (authRateLimit.size >= AUTH_RATE_LIMIT_MAX_ENTRIES) evictStaleEntries();
    authRateLimit.set(key, { attempts: 1, resetAt: now + 60_000 });
    return true;
  }
  if (current.attempts >= limit) return false;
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

/**
 * Failure counts for accounts that exist, kept apart from every other
 * counter. In the shared map a flood of made-up identifiers (each one a new
 * key) evicted the oldest entries, a real account's count among them, so the
 * guesser this limit exists for could reset it at will. Only a real account
 * gets a key here, so filling this map takes that many real accounts, and it
 * drops only expired counts. Guesses at unknown identifiers are counted in
 * the shared map, where losing one protects nobody.
 */
const accountFailures = new Map<string, { attempts: number; resetAt: number }>();
const ACCOUNT_FAILURES_MAX_ENTRIES = 100_000;

const failureCounts = (known: boolean) => (known ? accountFailures : authRateLimit);

export const accountLoginLimited = (key: string, known: boolean, now = Date.now()): boolean => {
  const current = failureCounts(known).get(key);
  return Boolean(
    current && current.resetAt > now && current.attempts >= ACCOUNT_LOGIN_FAILURE_LIMIT
  );
};

export const recordFailedLogin = (key: string, known: boolean, now = Date.now()): void => {
  const counts = failureCounts(known);
  const current = counts.get(key);
  if (current && current.resetAt > now) {
    current.attempts += 1;
    return;
  }
  if (known) {
    if (accountFailures.size >= ACCOUNT_FAILURES_MAX_ENTRIES)
      for (const [entry, value] of accountFailures)
        if (value.resetAt <= now) accountFailures.delete(entry);
  } else if (authRateLimit.size >= AUTH_RATE_LIMIT_MAX_ENTRIES) evictStaleEntries();
  counts.set(key, { attempts: 1, resetAt: now + ACCOUNT_LOGIN_WINDOW_MS });
};

const audit = async (
  database: Pick<Database, 'query'>,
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
  /** Unset when `GOOGLE_OAUTH_CLIENT_IDS` is empty: Google sign-in answers 503. */
  googleIdTokens?: GoogleIdTokenVerifier | undefined;
}

const SUSPENDED_MESSAGE =
  'This account is suspended. Contact support if you believe that is wrong.';

/**
 * The checks every new account passes, whichever way it signs up: the 18+
 * check from a date of birth (ADR-0014; checked, then dropped, migration 052),
 * a valid username if one was chosen, and a home area from the list. Returns
 * the message to send with a 400, or the normalised username.
 */
const signUpProblem = (details: {
  dateOfBirth: string;
  username?: string | undefined;
  homeArea?: string | undefined;
}): { problem: string } | { username: string | undefined } => {
  if (!isAdult(details.dateOfBirth, kolkataDate(new Date())))
    return { problem: 'You need to be 18 or older to use TURFR.' };
  const username = details.username === undefined ? undefined : normalizeUsername(details.username);
  if (username !== undefined) {
    const problem = usernameProblem(username);
    if (problem) return { problem: USERNAME_PROBLEM_MESSAGE[problem] };
  }
  if (details.homeArea !== undefined && !isHomeArea(details.homeArea))
    return { problem: 'Pick your area from the list.' };
  return { username };
};

/**
 * Creates an account with everything a new runner starts with, inside the
 * caller's transaction. `passwordHash` is null for a Google sign-up
 * (ADR-0018); `emailVerified` is true only when Google vouched for the address.
 */
const createAccount = async (
  client: Pick<Database, 'query'>,
  account: {
    email: string;
    passwordHash: string | null;
    username: string | undefined;
    homeArea: string | undefined;
    emailVerified: boolean;
  }
): Promise<string> => {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version,
       username, age_checked_by_birth_date, home_area,
       email_verified_at, email_verification_status, trust_established_at)
     VALUES ($1, $2, now(), $3,
       COALESCE($4, 'runner_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
       true, $5,
       CASE WHEN $6::boolean THEN now() END,
       CASE WHEN $6::boolean THEN 'verified' ELSE 'private_pilot' END,
       CASE WHEN $6::boolean THEN now() END)
     RETURNING id`,
    [
      account.email,
      account.passwordHash,
      LEGAL_POLICY_VERSION,
      account.username ?? null,
      account.homeArea ?? null,
      account.emailVerified
    ]
  );
  const created = inserted.rows[0]!.id;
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
};

export const registerAuthRoutes = ({
  routes,
  database,
  authSecret,
  googleIdTokens
}: AuthRouteDeps) => {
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
      if (!allowAuthAttempt(`register:${request.ip}`, SIGN_UP_ATTEMPTS_PER_MINUTE))
        return reply.code(429).send({ message: 'Too many attempts' });
      // ADR-0014: a date of birth is the 18+ check. It is checked here and
      // then dropped: only the fact that one was given is stored (migration
      // 052, DPDP data minimisation).
      const checked = signUpProblem(request.body);
      if ('problem' in checked) return reply.code(400).send({ message: checked.problem });

      const passwordHash = await hashPassword(request.body.password);
      try {
        const id = await withTransaction(database, (client) =>
          createAccount(client, {
            email: request.body.email.trim().toLowerCase(),
            passwordHash,
            username: checked.username,
            homeArea: request.body.homeArea,
            emailVerified: false
          })
        );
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
      const verification = await database.query<{ account_id: string }>(
        `INSERT INTO email_verification_tokens (account_id, token_hash, expires_at)
         SELECT id, $2, now() + $3::interval
         FROM accounts WHERE id = $1 AND deleted_at IS NULL
           AND (SELECT count(*) FROM email_verification_tokens live
                WHERE live.account_id = accounts.id AND live.consumed_at IS NULL
                  AND live.expires_at > now()
                  AND live.created_at > now() - interval '1 hour') < $4
         RETURNING account_id`,
        [
          accountId,
          sha256(randomBytes(32).toString('base64url')),
          emailVerificationLifetime,
          MAX_LIVE_EMAIL_LINKS
        ]
      );
      // The delivery provider consumes this opaque token; it is deliberately not included in API responses.
      if (verification.rows[0])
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
      // One transaction: a failure after the link was spent used up the link
      // and left the address unconfirmed.
      const verified = await withTransaction(database, async (client) => {
        const completed = await client.query<{ account_id: string }>(
          `UPDATE email_verification_tokens token SET consumed_at = now()
           FROM accounts account
           WHERE token.account_id = account.id AND token.token_hash = $1
             AND token.consumed_at IS NULL AND token.expires_at > now() AND account.deleted_at IS NULL
           RETURNING token.account_id`,
          [sha256(request.body.token)]
        );
        const accountId = completed.rows[0]?.account_id;
        if (!accountId) return false;
        await client.query(
          `UPDATE accounts SET email_verified_at = now(), email_verification_status = 'verified',
             trust_established_at = coalesce(trust_established_at, now()), updated_at = now()
           WHERE id = $1`,
          [accountId]
        );
        await audit(client, accountId, 'email_verification.completed', 'account', accountId);
        return true;
      });
      if (!verified)
        return reply.code(400).send({ message: 'Invalid or expired verification token' });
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
      const accounts = await database.query<{ id: string; password_hash: string | null }>(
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
      const known = accounts.rows[0] !== undefined;
      const accountKey = `login-account:${accounts.rows[0]?.id ?? identifier}`;
      if (accountLoginLimited(accountKey, known))
        return reply.code(429).send({ message: 'Too many attempts' });
      // An unknown address still pays for one argon2 verification, so the
      // response time does not reveal which addresses have accounts (R6). So
      // does an account with no password (it signed up with Google, ADR-0018),
      // which answers exactly like a wrong password.
      const storedHash = accounts.rows[0]?.password_hash;
      const passwordMatches = storedHash
        ? await verifyPassword(storedHash, request.body.password)
        : (await verifyPassword(await dummyPasswordHash(), request.body.password), false);
      if (!accounts.rows[0] || !passwordMatches) {
        recordFailedLogin(accountKey, known);
        return reply.code(401).send(genericAuthError);
      }
      // A suspended account is told why, and only after its password checked
      // out: answering before that would turn sign-in into a way to test
      // whether somebody else has been suspended.
      const restrictions = await loadRestrictions(database, accounts.rows[0].id);
      if (restrictions.signInBlocked)
        return reply.code(403).send({ message: restrictions.statement ?? SUSPENDED_MESSAGE });
      return issueSession(database, accounts.rows[0].id, authSecret);
    }
  );

  /**
   * Sign in with Google (ADR-0018). One route for both sign-in and sign-up:
   *
   * - A Google account already linked signs in to its RunSphere account.
   * - Otherwise, an existing account with the same address is linked only when
   *   that account has verified the address itself **and** Google is the
   *   authority for it (Gmail or Workspace). Linking an unverified account
   *   would let somebody who registered a victim's address with their own
   *   password keep a way in after the victim signs in with Google; trusting
   *   a non-Google address would let whoever holds a recycled mailbox's
   *   Google account take over the TURFR account.
   * - Otherwise a new account is created, after the same 18+ check as
   *   register. Without a date of birth the answer is 428 `needs_details`
   *   and nothing is stored, so the app asks and sends the token again.
   *
   * An account being erased answers like any failed sign-in (ADR-0012), and a
   * suspended one is told why only after Google has proved who is asking.
   */
  routes.post<{ Body: GoogleSignInRequest }>(
    '/v1/auth/google',
    {
      schema: {
        tags: ['auth'],
        body: GoogleSignInRequestSchema,
        response: {
          200: AuthResponseSchema,
          201: AuthResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          409: ErrorResponseSchema,
          428: GoogleSignInNeedsDetailsSchema,
          429: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      if (!googleIdTokens)
        return reply.code(503).send({ message: 'Google sign-in is not available' });
      if (!allowAuthAttempt(`google:${request.ip}`, SIGN_UP_ATTEMPTS_PER_MINUTE))
        return reply.code(429).send({ message: 'Too many attempts' });
      const google = await googleIdTokens(request.body.idToken);
      if (!google) return reply.code(401).send(genericAuthError);

      const signIn = async (accountId: string, status: 200 | 201) => {
        const restrictions = await loadRestrictions(database, accountId);
        if (restrictions.signInBlocked)
          return reply.code(403).send({ message: restrictions.statement ?? SUSPENDED_MESSAGE });
        return reply.code(status).send(await issueSession(database, accountId, authSecret));
      };

      const linked = await database.query<{ id: string; withdrawn: boolean }>(
        `SELECT account.id,
           (account.deleted_at IS NOT NULL OR account.deletion_requested_at IS NOT NULL) AS withdrawn
         FROM account_identities identity JOIN accounts account ON account.id = identity.account_id
         WHERE identity.provider = 'google' AND identity.provider_subject = $1`,
        [google.subject]
      );
      if (linked.rows[0]) {
        if (linked.rows[0].withdrawn) return reply.code(401).send(genericAuthError);
        await database.query(
          `UPDATE account_identities SET last_used_at = now()
           WHERE provider = 'google' AND provider_subject = $1`,
          [google.subject]
        );
        return signIn(linked.rows[0].id, 200);
      }

      const sameEmail = await database.query<{
        id: string;
        email_verified: boolean;
        withdrawn: boolean;
      }>(
        `SELECT id, email_verified_at IS NOT NULL AS email_verified,
           (deleted_at IS NOT NULL OR deletion_requested_at IS NOT NULL) AS withdrawn
         FROM accounts WHERE lower(email) = lower($1)`,
        [google.email]
      );
      const existing = sameEmail.rows[0];
      if (existing) {
        if (existing.withdrawn) return reply.code(401).send(genericAuthError);
        if (!existing.email_verified || !google.authoritative)
          return reply.code(409).send({
            message: 'You already have an account with this email. Sign in with your password.'
          });
        const restrictions = await loadRestrictions(database, existing.id);
        if (restrictions.signInBlocked)
          return reply.code(403).send({ message: restrictions.statement ?? SUSPENDED_MESSAGE });
        const added = await database.query<{ id: string }>(
          `INSERT INTO account_identities (account_id, provider, provider_subject)
           VALUES ($1, 'google', $2) ON CONFLICT DO NOTHING RETURNING id`,
          [existing.id, google.subject]
        );
        if (added.rows[0]) {
          await audit(database, existing.id, 'google_sign_in.linked', 'account', existing.id);
        } else {
          // Nothing inserted: this account already has a different Google
          // account linked, or a parallel request linked this one first.
          const holder = await database.query<{ account_id: string }>(
            `SELECT account_id FROM account_identities
             WHERE provider = 'google' AND provider_subject = $1`,
            [google.subject]
          );
          if (holder.rows[0]?.account_id !== existing.id)
            return reply.code(409).send({
              message: 'This account uses a different Google account. Sign in with that one.'
            });
        }
        return reply.code(200).send(await issueSession(database, existing.id, authSecret));
      }

      if (request.body.dateOfBirth === undefined)
        return reply.code(428).send({
          status: 'needs_details' as const,
          message: 'Add your date of birth to finish signing up.'
        });
      const checked = signUpProblem({ ...request.body, dateOfBirth: request.body.dateOfBirth });
      if ('problem' in checked) return reply.code(400).send({ message: checked.problem });
      try {
        const id = await withTransaction(database, async (client) => {
          const created = await createAccount(client, {
            email: google.email,
            passwordHash: null,
            username: checked.username,
            homeArea: request.body.homeArea,
            emailVerified: true
          });
          await client.query(
            `INSERT INTO account_identities (account_id, provider, provider_subject)
             VALUES ($1, 'google', $2)`,
            [created, google.subject]
          );
          await audit(client, created, 'google_sign_in.linked', 'account', created);
          return created;
        });
        return await signIn(id, 201);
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
        return reply.code(403).send({ message: refreshed.statement ?? SUSPENDED_MESSAGE });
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
