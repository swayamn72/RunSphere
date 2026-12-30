import { createHash, randomBytes } from 'node:crypto';
import { normalizeUsername } from '@runsphere/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  EmailChangeCompleteRequestSchema,
  EmailChangeRequestSchema,
  EmailChangeRequestedResponseSchema,
  ErrorResponseSchema,
  PasswordResetCompleteRequestSchema,
  PasswordResetRequestSchema,
  PasswordResetRequestedResponseSchema,
  PublicDeletionCompleteRequestSchema,
  PublicDeletionRequestSchema,
  PublicDeletionRequestedResponseSchema,
  StaffRolesResponseSchema,
  type EmailChangeCompleteRequest,
  type EmailChangeRequest,
  type PasswordResetCompleteRequest,
  type PasswordResetRequest,
  type PublicDeletionCompleteRequest,
  type PublicDeletionRequest,
  type StaffRolesResponse
} from '@runsphere/contracts';
import { sha256, withTransaction, type Database } from '@runsphere/db';
import { hashPassword, verifyAccessToken } from './auth.js';
import { allowAuthAttempt, MAX_LIVE_EMAIL_LINKS } from './auth-routes.js';
import type { AppleAuth } from './apple-auth.js';
import type { GoogleIdTokenVerifier } from './google-id-token.js';
import { hideAccountPendingErasure, spendPasswordResetLinks } from './account-withdrawal.js';
import { reauthenticate, reauthenticationRefusal } from './reauthentication.js';
import { staffRoles } from './staff-roles.js';

export interface AccountLifecycleRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
  /** Checks a fresh Google sign-in standing in for a password (ADR-0018). */
  googleIdTokens?: GoogleIdTokenVerifier | undefined;
  /** The same for Apple (ADR-0035). */
  apple?: AppleAuth | undefined;
}

const passwordResetLifetime = '1 hour';
const emailChangeLifetime = '24 hours';
const deletionLifetime = '24 hours';

const accountIdFrom = (request: FastifyRequest, secret: string): string | undefined => {
  const value = request.headers.authorization;
  return value?.startsWith('Bearer ') ? verifyAccessToken(value.slice(7), secret) : undefined;
};

const requireAccount = (
  request: FastifyRequest,
  reply: FastifyReply,
  secret: string
): string | undefined => {
  const accountId = accountIdFrom(request, secret);
  if (!accountId) void reply.code(401).send({ message: 'Unauthorized' });
  return accountId;
};

const audit = (
  database: Pick<Database, 'query'>,
  accountId: string,
  eventType: string,
  resourceType: string,
  resourceId?: string,
  metadata: Record<string, unknown> = {}
): Promise<{ rows: unknown[] }> =>
  database.query(
    `INSERT INTO privacy_audit_events (account_id, actor_account_id, event_type, resource_type, resource_id, metadata)
     VALUES ($1, $1, $2, $3, $4, $5)`,
    [accountId, eventType, resourceType, resourceId ?? null, JSON.stringify(metadata)]
  );

const revokeAllSessions = async (
  database: Pick<Database, 'query'>,
  accountId: string
): Promise<void> => {
  await database.query(
    `UPDATE refresh_token_families SET revoked_at = coalesce(revoked_at, now())
     WHERE account_id = $1 AND revoked_at IS NULL`,
    [accountId]
  );
};

/**
 * A pending move to another address is what a stolen session would use to
 * take the account over, so anything that proves the owner is back in control
 * (a password reset, every session revoked) cancels it. Otherwise the link
 * already sitting in the other inbox would still work afterwards.
 */
const cancelPendingEmailChanges = (
  database: Pick<Database, 'query'>,
  accountId: string
): Promise<unknown> =>
  database.query(
    `UPDATE email_change_requests SET status = 'cancelled'
     WHERE account_id = $1 AND status = 'pending'`,
    [accountId]
  );

/**
 * Email changes one account may ask for in a day. Each sends a message to an
 * address the requester chose, so without a cap any account could use the
 * app to mail strangers, and complaints about that would put password reset
 * mail at risk for everyone.
 */
export const EMAIL_CHANGES_PER_DAY = 5;

export const registerAccountLifecycleRoutes = ({
  routes,
  database,
  authSecret,
  googleIdTokens,
  apple
}: AccountLifecycleRouteDeps): void => {
  routes.post<{ Body: PasswordResetRequest }>(
    '/v1/account/password-reset',
    {
      schema: {
        tags: ['auth'],
        body: PasswordResetRequestSchema,
        response: {
          202: PasswordResetRequestedResponseSchema,
          429: ErrorResponseSchema,
          503: ErrorResponseSchema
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
      if (!allowAuthAttempt(`password-reset:${request.ip}:${identifier}`))
        return reply.code(429).send({ message: 'Too many attempts' });
      const account = await database.query<{ id: string }>(
        `INSERT INTO password_reset_tokens (account_id, token_hash, expires_at)
         SELECT id, $1, now() + $2::interval
         FROM accounts WHERE lower(${byEmail ? 'email' : 'username'}) = lower($3)
           AND deleted_at IS NULL AND deletion_requested_at IS NULL
           AND (SELECT count(*) FROM password_reset_tokens live
                WHERE live.account_id = accounts.id AND live.consumed_at IS NULL
                  AND live.expires_at > now()
                  AND live.created_at > now() - interval '1 hour') < $4
         RETURNING account_id AS id`,
        [
          createHash('sha256').update(randomBytes(32)).digest('hex'),
          passwordResetLifetime,
          identifier,
          MAX_LIVE_EMAIL_LINKS
        ]
      );
      // Generic on purpose: never reveal whether the address exists.
      if (account.rows[0]) {
        await audit(
          database,
          account.rows[0].id,
          'password_reset.requested',
          'account',
          account.rows[0].id
        );
      }
      return reply.code(202).send({ status: 'requested' });
    }
  );

  routes.post<{ Body: PasswordResetCompleteRequest }>(
    '/v1/account/password-reset/complete',
    {
      schema: {
        tags: ['auth'],
        body: PasswordResetCompleteRequestSchema,
        response: {
          204: { type: 'null' },
          400: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const tokenHash = createHash('sha256').update(request.body.token).digest('hex');
      const completed = await withTransaction(database, async (client) => {
        // The account first, then its links: an email change takes the same
        // lock before spending links, so the two (or two resets) queue up
        // instead of deadlocking on each other's tokens.
        const owner = await client.query<{ account_id: string }>(
          `SELECT account_id FROM password_reset_tokens
           WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()`,
          [tokenHash]
        );
        if (!owner.rows[0]) return false;
        await client.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [
          owner.rows[0].account_id
        ]);
        const { rows } = await client.query<{ account_id: string }>(
          `UPDATE password_reset_tokens SET consumed_at = now()
           WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
           RETURNING account_id`,
          [tokenHash]
        );
        const accountId = rows[0]?.account_id;
        if (!accountId) return false;
        await spendPasswordResetLinks(client, accountId);
        await client.query(
          'UPDATE accounts SET password_hash = $2, updated_at = now() WHERE id = $1',
          [accountId, await hashPassword(request.body.newPassword)]
        );
        await revokeAllSessions(client, accountId);
        await cancelPendingEmailChanges(client, accountId);
        await audit(client, accountId, 'password_reset.completed', 'account', accountId);
        return true;
      });
      if (!completed) return reply.code(400).send({ message: 'Invalid or expired reset token' });
      return reply.code(204).send();
    }
  );

  routes.post<{ Body: EmailChangeRequest }>(
    '/v1/account/email-change',
    {
      schema: {
        tags: ['account'],
        headers: ActivityAuthorizationHeadersSchema,
        body: EmailChangeRequestSchema,
        response: {
          202: EmailChangeRequestedResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          409: ErrorResponseSchema,
          429: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      // Limits password guessing through this route, as deletion does.
      if (!allowAuthAttempt(`email-change:${accountId}`))
        return reply.code(429).send({ message: 'Too many attempts' });
      const checked = await reauthenticate(database, accountId, request.body, {
        google: googleIdTokens,
        apple: apple?.identityTokens
      });
      if (checked !== 'ok') {
        const refusal = reauthenticationRefusal(checked);
        return reply.code(refusal.code).send({ message: refusal.message });
      }
      const recent = await database.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM email_change_requests
         WHERE account_id = $1 AND created_at > now() - interval '1 day'`,
        [accountId]
      );
      if (Number(recent.rows[0]?.count ?? 0) >= EMAIL_CHANGES_PER_DAY)
        return reply
          .code(429)
          .send({ message: 'You have changed your email a few times today. Try again tomorrow.' });
      const newEmail = request.body.newEmail.trim().toLowerCase();
      const account = await database.query<{ email: string }>(
        'SELECT email FROM accounts WHERE id = $1 AND deleted_at IS NULL',
        [accountId]
      );
      if (!account.rows[0]) return reply.code(401).send({ message: 'Unauthorized' });
      if (account.rows[0].email === newEmail)
        return reply.code(400).send({ message: 'New email must differ from current email' });
      const taken = await database.query<{ id: string }>(
        'SELECT id FROM accounts WHERE lower(email) = lower($1) AND id <> $2 AND deleted_at IS NULL',
        [newEmail, accountId]
      );
      if (taken.rows[0]) return reply.code(409).send({ message: 'Email unavailable' });
      // Only the latest request can complete: an older link still out there
      // must not move the account to an address its owner has moved on from.
      const created = await withTransaction(database, async (client) => {
        await cancelPendingEmailChanges(client, accountId);
        return client.query<{ id: string }>(
          `INSERT INTO email_change_requests (account_id, old_email, new_email, token_hash, expires_at)
           SELECT $1, email, $2, $3, now() + $4::interval
           FROM accounts WHERE id = $1 AND deleted_at IS NULL
           RETURNING id`,
          [accountId, newEmail, sha256(randomBytes(32).toString('base64url')), emailChangeLifetime]
        );
      });
      await audit(database, accountId, 'email_change.requested', 'account', created.rows[0]!.id, {
        oldEmail: account.rows[0].email,
        newEmail
      });
      return reply.code(202).send({ status: 'requested' });
    }
  );

  routes.post<{ Body: EmailChangeCompleteRequest }>(
    '/v1/account/email-change/complete',
    {
      schema: {
        tags: ['account'],
        body: EmailChangeCompleteRequestSchema,
        response: {
          204: { type: 'null' },
          400: ErrorResponseSchema,
          409: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      // One transaction, so an address taken meanwhile (23505) rolls the
      // token back to pending instead of spending it on a change that failed.
      let row: { account_id: string; old_email: string; new_email: string } | undefined;
      try {
        row = await withTransaction(database, async (client) => {
          const tokenHash = sha256(request.body.token);
          // The account first, then its request: the order a password reset
          // takes them in. Locking the request first let the two wait on
          // each other until PostgreSQL aborted one as a deadlock.
          const owner = await client.query<{ account_id: string }>(
            `SELECT account_id FROM email_change_requests
             WHERE token_hash = $1 AND status = 'pending' AND expires_at > now()`,
            [tokenHash]
          );
          if (!owner.rows[0]) return undefined;
          await client.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [
            owner.rows[0].account_id
          ]);
          const verified = await client.query<{
            account_id: string;
            old_email: string;
            new_email: string;
          }>(
            `UPDATE email_change_requests SET status = 'verified', verified_at = now()
             WHERE token_hash = $1 AND status = 'pending'
               AND expires_at > now()
             RETURNING account_id, old_email, new_email`,
            [tokenHash]
          );
          const found = verified.rows[0];
          if (!found) return undefined;
          await client.query(
            `UPDATE accounts SET email = $2, email_verified_at = now(),
               email_verification_status = 'verified', updated_at = now()
             WHERE id = $1`,
            [found.account_id, found.new_email]
          );
          await revokeAllSessions(client, found.account_id);
          // Any other request still out there (two sent at once can both be
          // pending) must not move the account again.
          await cancelPendingEmailChanges(client, found.account_id);
          // Reset links went to the old address, which may no longer be the
          // runner's (B61).
          await spendPasswordResetLinks(client, found.account_id);
          return found;
        });
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          return reply.code(409).send({ message: 'Email unavailable' });
        throw error;
      }
      if (!row) return reply.code(400).send({ message: 'Invalid or expired email-change token' });
      await audit(database, row.account_id, 'email_change.completed', 'account', row.account_id, {
        oldEmail: row.old_email,
        newEmail: row.new_email
      });
      return reply.code(204).send();
    }
  );

  routes.post<{ Body: PublicDeletionRequest }>(
    '/v1/account/deletion-request',
    {
      schema: {
        tags: ['account'],
        body: PublicDeletionRequestSchema,
        response: {
          202: PublicDeletionRequestedResponseSchema,
          429: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const email = request.body.email.trim().toLowerCase();
      if (!allowAuthAttempt(`deletion-request:${request.ip}:${email}`))
        return reply.code(429).send({ message: 'Too many attempts' });
      const account = await database.query<{ id: string }>(
        'SELECT id FROM accounts WHERE lower(email) = lower($1) AND deleted_at IS NULL',
        [email]
      );
      // Generic on purpose: never reveal whether the address exists.
      if (account.rows[0]) {
        await database.query(
          `INSERT INTO public_deletion_requests (email, account_id, verification_token_hash,
             expires_at)
           SELECT lower($1), $2::uuid, $3, now() + $4::interval
           WHERE (SELECT count(*) FROM public_deletion_requests live
                  WHERE live.email = lower($1) AND live.status = 'requested'
                    AND live.expires_at > now()
                    AND live.created_at > now() - interval '1 hour') < $5`,
          [
            email,
            account.rows[0].id,
            sha256(randomBytes(32).toString('base64url')),
            deletionLifetime,
            MAX_LIVE_EMAIL_LINKS
          ]
        );
      }
      return reply.code(202).send({ status: 'requested' });
    }
  );

  routes.post<{ Body: PublicDeletionCompleteRequest }>(
    '/v1/account/deletion-request/complete',
    {
      schema: {
        tags: ['account'],
        body: PublicDeletionCompleteRequestSchema,
        response: {
          204: { type: 'null' },
          400: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      // One transaction (B53). The token used to be spent first and the
      // deletion scheduled after, so a failure in between used up the link
      // and deleted nothing. And the account was looked up by address at
      // this point, so an address that had moved to another account since
      // the request deleted that one. Now the request carries its account,
      // which must still hold the address the link was sent to.
      const scheduled = await withTransaction(database, async (client) => {
        const spent = await client.query<{ email: string; account_id: string | null }>(
          `UPDATE public_deletion_requests SET status = 'verified', completed_at = now()
           WHERE verification_token_hash = $1
             AND status = 'requested' AND expires_at > now()
           RETURNING email, account_id`,
          [sha256(request.body.token)]
        );
        const found = spent.rows[0];
        if (!found?.account_id) return false;
        const account = await client.query<{ id: string }>(
          `UPDATE accounts SET deletion_requested_at = coalesce(deletion_requested_at, now()),
             profile_visibility = 'private', updated_at = now()
           WHERE id = $1 AND lower(email) = lower($2) AND deleted_at IS NULL
           RETURNING id`,
          [found.account_id, found.email]
        );
        if (!account.rows[0]) {
          await client.query(
            `UPDATE public_deletion_requests SET status = 'cancelled'
             WHERE verification_token_hash = $1`,
            [sha256(request.body.token)]
          );
          return false;
        }
        // The rest of what the signed-in request does (ADR-0012): signed out
        // everywhere, live location sharing stopped, and a record of it.
        await revokeAllSessions(client, found.account_id);
        await hideAccountPendingErasure(client, found.account_id);
        await client.query(
          `UPDATE safety_share_sessions SET status = 'revoked', revoked_at = now()
           WHERE account_id = $1 AND status = 'active'`,
          [found.account_id]
        );
        await client.query(
          `INSERT INTO privacy_audit_events (account_id, actor_account_id, event_type,
             resource_type, resource_id)
           VALUES ($1, $1, 'account_deletion.requested', 'account', $1)`,
          [found.account_id]
        );
        return true;
      });
      if (!scheduled) return reply.code(400).send({ message: 'Invalid or expired deletion token' });
      return reply.code(204).send();
    }
  );

  routes.get(
    '/v1/staff/roles',
    {
      schema: {
        tags: ['staff'],
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: StaffRolesResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const response: StaffRolesResponse = { roles: await staffRoles(database, accountId) };
      return response;
    }
  );
};
