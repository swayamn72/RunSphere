import { randomUUID } from 'node:crypto';
import type { AppleSignIn } from '@runsphere/application/apple-sign-in';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDelivery } from './delivery.js';
import { convergeAccountDeletion, processNextDelivery } from './worker.js';

/**
 * ADR-0035 against real PostgreSQL: erasing an account made with Apple leaves
 * a job that revokes its token, retries while Apple is down, and keeps nothing
 * about the runner once done.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const logger = { info: () => undefined, error: () => undefined };

const revoke = vi.fn(async (_token: string) => undefined);
const apple: AppleSignIn = {
  clientId: 'com.example.turfr',
  exchangeCode: () => Promise.reject(new Error('not used here')),
  revoke,
  sealToken: (subject, token) => Buffer.from(`${subject}|${token}`),
  openToken: (subject, sealed) => {
    const [owner, token] = sealed.toString().split('|');
    if (owner !== subject || !token) throw new Error('not this subject');
    return token;
  }
};

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);
beforeEach(() => revoke.mockClear());
afterAll(() => db.end());

const appleAccount = async (subject: string) => {
  const account = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, age_asserted_at, age_policy_version)
     VALUES ($1, now(), '2026-01') RETURNING id`,
    [`apple-revoke-${randomUUID()}@example.test`]
  );
  const accountId = account.rows[0]!.id;
  const identity = await db.query<{ id: string }>(
    `INSERT INTO account_identities (account_id, provider, provider_subject, sealed_refresh_token)
     VALUES ($1, 'apple', $2, $3) RETURNING id`,
    [accountId, subject, apple.sealToken(subject, 'refresh-token')]
  );
  return { accountId, identityId: identity.rows[0]!.id };
};
const erase = async (accountId: string) => {
  await db.query(
    `UPDATE accounts SET deletion_requested_at = '2000-01-01T00:00:00Z' WHERE id = $1`,
    [accountId]
  );
  await convergeAccountDeletion(db);
  const left = await db.query('SELECT 1 FROM accounts WHERE id = $1', [accountId]);
  expect(left.rows).toHaveLength(0);
};
const job = async (identityId: string) =>
  (
    await db.query<{ topic: string; payload: unknown; done: boolean; waiting: boolean }>(
      `SELECT topic, payload, processed_at IS NOT NULL AS done,
         next_attempt_at IS NOT NULL AS waiting
       FROM outbox_events WHERE aggregate_id = $1`,
      [identityId]
    )
  ).rows[0];

describePostgis('erasing an account made with Apple', () => {
  it('waits out an Apple outage, revokes the token, then forgets it', async () => {
    const subject = `sub-${randomUUID()}`;
    const { accountId, identityId } = await appleAccount(subject);
    await erase(accountId);
    expect(await job(identityId)).toMatchObject({ topic: 'apple.revoke', done: false });

    const deliver = createDelivery({ db, logger, apple });
    revoke.mockRejectedValueOnce(new Error('Apple revoke answered 503'));
    await processNextDelivery(db, deliver, identityId);
    expect(await job(identityId)).toMatchObject({ done: false, waiting: true });

    await db.query('UPDATE outbox_events SET next_attempt_at = now() WHERE aggregate_id = $1', [
      identityId
    ]);
    await processNextDelivery(db, deliver, identityId);
    expect(revoke).toHaveBeenLastCalledWith('refresh-token');
    expect(await job(identityId)).toMatchObject({ done: true, payload: {} });
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = $1', [identityId]);
  });

  it('keeps the job while the worker has no Apple settings', async () => {
    const { accountId, identityId } = await appleAccount(`sub-${randomUUID()}`);
    await erase(accountId);
    await processNextDelivery(db, createDelivery({ db, logger }), identityId);
    expect(await job(identityId)).toMatchObject({ done: false, waiting: true });
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = $1', [identityId]);
  });

  it('leaves Apple alone when the runner has already signed up again', async () => {
    const subject = `sub-${randomUUID()}`;
    const old = await appleAccount(subject);
    await erase(old.accountId);
    const back = await appleAccount(subject);
    await processNextDelivery(db, createDelivery({ db, logger, apple }), old.identityId);
    expect(revoke).not.toHaveBeenCalled();
    expect(await job(old.identityId)).toMatchObject({ done: true, payload: {} });
    await erase(back.accountId);
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])', [
      [old.identityId, back.identityId]
    ]);
  });
});
