import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convergeAccountDeletion, longRetryAttempts, processNextDelivery } from './worker.js';

/**
 * Watch-brand jobs in the worker (ADR-0020 5b) against real PostgreSQL:
 * erasing an account leaves a job to revoke its brand access and takes its
 * queued imports with it, and brand jobs keep trying for about a day where
 * other jobs stop after five tries.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);
afterAll(async () => {
  await db.end();
});

const account = async () => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`wearable-jobs-${randomUUID()}@example.test`]
  );
  return created.rows[0]!.id;
};

describePostgis('erasing an account with a watch connected', () => {
  it('leaves a revoke job for the brand and drops the account’s queued imports', async () => {
    const accountId = await account();
    const connection = await db.query<{ id: string }>(
      `INSERT INTO wearable_connections (account_id, provider, provider_user_id, tokens)
       VALUES ($1, 'polar', $2, $3) RETURNING id`,
      [accountId, `p-${randomUUID()}`, Buffer.from('sealed')]
    );
    const connectionId = connection.rows[0]!.id;
    await db.query(
      `INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ('wearable.import', $1, $2)`,
      [randomUUID(), JSON.stringify({ provider: 'polar', accountId, connectionId, runId: 'r' })]
    );
    await db.query('UPDATE accounts SET deletion_requested_at = now() WHERE id = $1', [accountId]);

    for (let sweep = 0; sweep < 5; sweep += 1) {
      await convergeAccountDeletion(db);
      const gone = await db.query('SELECT 1 FROM accounts WHERE id = $1', [accountId]);
      if (gone.rows.length === 0) break;
    }

    const left = await db.query<{ topic: string; payload: Record<string, unknown> }>(
      `SELECT topic, payload FROM outbox_events
       WHERE aggregate_id = $1 OR payload->>'accountId' = $2`,
      [connectionId, accountId]
    );
    expect(left.rows.map((row) => row.topic)).toEqual(['wearable.revoke']);
    expect(left.rows[0]!.payload).toMatchObject({
      provider: 'polar',
      tokens: Buffer.from('sealed').toString('base64')
    });
    const connections = await db.query('SELECT 1 FROM wearable_connections WHERE id = $1', [
      connectionId
    ]);
    expect(connections.rows).toHaveLength(0);
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = $1', [connectionId]);
  });
});

describePostgis('how long a failing job keeps trying', () => {
  const failing = async () => {
    throw new Error('brand down');
  };
  const job = async (topic: string, attempts: number) => {
    const aggregateId = randomUUID();
    await db.query(
      `INSERT INTO outbox_events (topic, aggregate_id, payload, attempts) VALUES ($1, $2, '{}', $3)`,
      [topic, aggregateId, attempts]
    );
    return aggregateId;
  };
  const state = async (aggregateId: string) =>
    (
      await db.query<{ failed: boolean; waiting: boolean }>(
        `SELECT failed_at IS NOT NULL AS failed, next_attempt_at IS NOT NULL AS waiting
         FROM outbox_events WHERE aggregate_id = $1`,
        [aggregateId]
      )
    ).rows[0];

  it('gives other jobs five tries', async () => {
    const email = await job('email.transactional', 4);
    await processNextDelivery(db, failing, email);
    expect(await state(email)).toEqual({ failed: true, waiting: false });
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = $1', [email]);
  });

  it('keeps a watch import trying past five, and stops at its own budget', async () => {
    const early = await job('wearable.import', 4);
    await processNextDelivery(db, failing, early);
    expect(await state(early)).toEqual({ failed: false, waiting: true });

    const last = await job('wearable.revoke', longRetryAttempts - 1);
    await processNextDelivery(db, failing, last);
    expect(await state(last)).toEqual({ failed: true, waiting: false });
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])', [
      [early, last]
    ]);
  });
});
