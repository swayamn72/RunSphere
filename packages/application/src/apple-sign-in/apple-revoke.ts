import type { Database } from '@runsphere/db';
import type { AppleSignIn } from './apple-client.js';

/**
 * Telling Apple an erased account is gone (ADR-0035). App Review guideline
 * 5.1.1(v): deleting an account made with Sign in with Apple must revoke its
 * tokens.
 *
 * It follows the watch brands (`wearable-revoke.ts`): erasure can't wait on
 * Apple being up, so in the erasure transaction the sealed token becomes an
 * `apple.revoke` job, which the worker retries for about a day and then blanks.
 * Doing it at erasure covers every way an account is deleted: in the app with
 * any proof, or on the web.
 */

export const APPLE_REVOKE_TOPIC = 'apple.revoke';

type Queryable = Pick<Database, 'query'>;

/** In the erasure transaction, before the account row goes. */
export const queueAppleRevoke = async (client: Queryable, accountId: string): Promise<void> => {
  await client.query(
    `INSERT INTO outbox_events (topic, aggregate_id, payload)
     SELECT $2, id, jsonb_build_object(
       'subject', provider_subject,
       'token', encode(sealed_refresh_token, 'base64'))
     FROM account_identities
     WHERE account_id = $1 AND provider = 'apple' AND sealed_refresh_token IS NOT NULL`,
    [accountId, APPLE_REVOKE_TOPIC]
  );
};

const jobFrom = (payload: unknown): { subject: string; token: string } | undefined => {
  const value = payload as { subject?: unknown; token?: unknown } | null;
  return value && typeof value.subject === 'string' && typeof value.token === 'string'
    ? { subject: value.subject, token: value.token }
    : undefined;
};

/**
 * The worker's `apple.revoke` job. 'done' when there is nothing (left) to
 * revoke; throws to try again later, including while the worker isn't set up
 * for Apple.
 */
export const revokeErasedAppleSignIn = async (
  db: Queryable,
  identityId: string,
  payload: unknown,
  apple: AppleSignIn | undefined
): Promise<'revoked' | 'done'> => {
  const job = jobFrom(payload);
  if (!job) return 'done';
  if (!apple) throw new Error("worker isn't set up for Sign in with Apple");
  // Revoking ends the runner's whole Apple sign-in for TURFR, so if they have
  // already signed up again it would end the new account's too. That account
  // carries a token of its own for when it goes.
  const signedUpAgain = await db.query(
    `SELECT 1 FROM account_identities WHERE provider = 'apple' AND provider_subject = $1`,
    [job.subject]
  );
  const revoke = !signedUpAgain.rows[0];
  if (revoke) await apple.revoke(apple.openToken(job.subject, Buffer.from(job.token, 'base64')));
  await db.query(
    `UPDATE outbox_events SET payload = '{}'::jsonb WHERE topic = $1 AND aggregate_id = $2`,
    [APPLE_REVOKE_TOPIC, identityId]
  );
  return revoke ? 'revoked' : 'done';
};
