import { createHash, randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createPushDelivery,
  pushDevicePageSize,
  type PushMessage,
  type PushSendResult
} from './push-delivery.js';
import { createDelivery } from './delivery.js';
import { processNextDelivery } from './worker.js';

/**
 * Per-device outcomes need a real database check: a stub can claim the retry
 * query omitted an already-sent device even when its NOT EXISTS predicate is
 * wrong. Enable with RUN_POSTGIS_INTEGRATION=1 and an isolated DATABASE_URL.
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

const tokenHash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

const createAccount = async () => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
     VALUES ($1, 'x', now(), '2026-01') RETURNING id`,
    [`push-outcomes-${randomUUID()}@example.test`]
  );
  return created.rows[0]!.id;
};

describePostgis('per-device push delivery outcomes', () => {
  it('continues a >page notification through the same outbox event without exhausting retries', async () => {
    const accountId = await createAccount();
    try {
      const tokens = Array.from(
        { length: pushDevicePageSize * 2 + 1 },
        (_unused, index) => `push-page-${randomUUID()}-${index}`
      );
      for (const token of tokens) {
        await db.query(
          `INSERT INTO push_devices (account_id, platform, token, token_hash)
           VALUES ($1, 'android', $2, $3)`,
          [accountId, token, tokenHash(token)]
        );
      }
      const notification = await db.query<{ id: string }>(
        `INSERT INTO notification_inbox (account_id, kind, title, body)
         VALUES ($1, 'account', 'Account update', 'Your account changed.') RETURNING id`,
        [accountId]
      );
      const notificationId = notification.rows[0]!.id;
      const sender = vi.fn(async (_message: PushMessage): Promise<PushSendResult> => 'sent');
      const deliver = createPushDelivery({
        db,
        sender,
        logger: { info: vi.fn(), error: vi.fn() }
      });

      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);
      const deferred = await db.query<{
        attempts: number;
        processed_at: Date | null;
        failed_at: Date | null;
      }>(
        `SELECT attempts, processed_at, failed_at FROM outbox_events
         WHERE topic = 'notification.created' AND aggregate_id = $1`,
        [notificationId]
      );
      expect(deferred.rows).toEqual([{ attempts: 0, processed_at: null, failed_at: null }]);

      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);
      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);

      expect(sender.mock.calls.map(([message]) => message.token)).toHaveLength(tokens.length);
      expect(new Set(sender.mock.calls.map(([message]) => message.token))).toEqual(new Set(tokens));
      const completed = await db.query<{
        attempts: number;
        processed_at: Date | null;
        failed_at: Date | null;
      }>(
        `SELECT attempts, processed_at, failed_at FROM outbox_events
         WHERE topic = 'notification.created' AND aggregate_id = $1`,
        [notificationId]
      );
      expect(completed.rows[0]?.attempts).toBe(1);
      expect(completed.rows[0]?.processed_at).toBeInstanceOf(Date);
      expect(completed.rows[0]?.failed_at).toBeNull();
    } finally {
      await db.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    }
  });

  it('retries only a transiently failed sibling device', async () => {
    const accountId = await createAccount();
    try {
      const deviceIds: string[] = [];
      for (const token of ['push-token-one', 'push-token-two']) {
        const device = await db.query<{ id: string }>(
          `INSERT INTO push_devices (account_id, platform, token, token_hash)
           VALUES ($1, 'android', $2, $3) RETURNING id`,
          [accountId, token, tokenHash(token)]
        );
        deviceIds.push(device.rows[0]!.id);
      }
      const notification = await db.query<{ id: string }>(
        `INSERT INTO notification_inbox (account_id, kind, title, body)
         VALUES ($1, 'account', 'Account update', 'Your account changed.') RETURNING id`,
        [accountId]
      );
      const notificationId = notification.rows[0]!.id;
      const outcomes: PushSendResult[] = ['sent', 'failed', 'sent'];
      const sender = vi.fn(async (_message: { token: string }): Promise<PushSendResult> =>
        outcomes.shift()!
      );
      const deliver = createPushDelivery({
        db,
        sender,
        logger: { info: vi.fn(), error: vi.fn() }
      });

      await expect(
        deliver('notification.created', notificationId, {}, { attempt: 1 })
      ).rejects.toThrow('push delivery failed for 1 device(s)');
      await expect(
        deliver('notification.created', notificationId, {}, { attempt: 2 })
      ).resolves.toBeUndefined();

      expect(sender.mock.calls.map(([message]) => message.token)).toEqual([
        'push-token-one',
        'push-token-two',
        'push-token-two'
      ]);
      const recorded = await db.query<{ device_id: string; outcome: string }>(
        `SELECT device_id, outcome FROM push_dispatch_device_outcomes
         WHERE notification_id = $1 ORDER BY device_id`,
        [notificationId]
      );
      expect(recorded.rows).toEqual(
        deviceIds.sort().map((deviceId) => ({ device_id: deviceId, outcome: 'sent' }))
      );
      const dispatch = await db.query<{ device_count: number }>(
        'SELECT device_count FROM push_dispatches WHERE notification_id = $1',
        [notificationId]
      );
      expect(dispatch.rows[0]?.device_count).toBe(2);
    } finally {
      await db.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    }
  });

  it('tries a healthy tail after more than five throwing pages before consuming a retry round', async () => {
    const accountId = await createAccount();
    try {
      const leadingFailures = pushDevicePageSize * 5;
      const tokens = [
        ...Array.from(
          { length: leadingFailures },
          (_unused, index) => `push-failed-${randomUUID()}-${index}`
        ),
        `push-tail-${randomUUID()}`
      ];
      for (const token of tokens) {
        await db.query(
          `INSERT INTO push_devices (account_id, platform, token, token_hash)
           VALUES ($1, 'android', $2, $3)`,
          [accountId, token, tokenHash(token)]
        );
      }
      const notification = await db.query<{ id: string }>(
        `INSERT INTO notification_inbox (account_id, kind, title, body)
         VALUES ($1, 'account', 'Account update', 'Your account changed.') RETURNING id`,
        [accountId]
      );
      const notificationId = notification.rows[0]!.id;
      const tail = tokens.at(-1)!;
      const sender = vi.fn(async (message: PushMessage): Promise<PushSendResult> => {
        if (message.token === tail) return 'sent';
        throw new Error('provider transport failure');
      });
      const deliver = createPushDelivery({
        db,
        sender,
        logger: { info: vi.fn(), error: vi.fn() }
      });

      for (let page = 0; page < 6; page += 1)
        await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);

      expect(sender.mock.calls.map(([message]) => message.token)).toContain(tail);
      const outbox = await db.query<{
        attempts: number;
        processed_at: Date | null;
        failed_at: Date | null;
      }>(
        `SELECT attempts, processed_at, failed_at FROM outbox_events
         WHERE topic = 'notification.created' AND aggregate_id = $1`,
        [notificationId]
      );
      expect(outbox.rows).toEqual([{ attempts: 1, processed_at: null, failed_at: null }]);
    } finally {
      await db.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    }
  });

  it('forwards the claimed retry round through createDelivery before retrying a failed device', async () => {
    const accountId = await createAccount();
    try {
      const token = `push-router-${randomUUID()}`;
      await db.query(
        `INSERT INTO push_devices (account_id, platform, token, token_hash)
         VALUES ($1, 'android', $2, $3)`,
        [accountId, token, tokenHash(token)]
      );
      const notification = await db.query<{ id: string }>(
        `INSERT INTO notification_inbox (account_id, kind, title, body)
         VALUES ($1, 'account', 'Account update', 'Your account changed.') RETURNING id`,
        [accountId]
      );
      const notificationId = notification.rows[0]!.id;
      const outcomes: PushSendResult[] = ['failed', 'sent'];
      const sender = vi.fn(async (): Promise<PushSendResult> => outcomes.shift()!);
      const deliver = createDelivery({
        db,
        logger: { info: vi.fn(), error: vi.fn() },
        pushSender: sender
      });

      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);
      expect(sender).toHaveBeenCalledTimes(1);
      const afterFirst = await db.query<{
        attempts: number;
        claimed_at: Date | null;
        processed_at: Date | null;
        last_error: string | null;
      }>(
        `SELECT attempts, claimed_at, processed_at, last_error FROM outbox_events
         WHERE topic = 'notification.created' AND aggregate_id = $1`,
        [notificationId]
      );
      expect(afterFirst.rows).toEqual([
        { attempts: 1, claimed_at: null, processed_at: null, last_error: expect.any(String) }
      ]);
      const released = await db.query<{ attempts: number; claimed_at: Date | null }>(
        `UPDATE outbox_events
         SET next_attempt_at = now() - interval '1 second'
         WHERE topic = 'notification.created' AND aggregate_id = $1
         RETURNING attempts, claimed_at`,
        [notificationId]
      );
      expect(released.rows).toEqual([{ attempts: 1, claimed_at: null }]);
      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);

      expect(sender).toHaveBeenCalledTimes(2);
      const completed = await db.query<{ attempts: number; processed_at: Date | null }>(
        `SELECT attempts, processed_at FROM outbox_events
         WHERE topic = 'notification.created' AND aggregate_id = $1`,
        [notificationId]
      );
      expect(completed.rows[0]?.attempts).toBe(2);
      expect(completed.rows[0]?.processed_at).toBeInstanceOf(Date);
      const outcome = await db.query<{ outcome: string; attempted_round: number }>(
        `SELECT outcome, attempted_round FROM push_dispatch_device_outcomes
         WHERE notification_id = $1`,
        [notificationId]
      );
      expect(outcome.rows).toEqual([{ outcome: 'sent', attempted_round: 2 }]);
    } finally {
      await db.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    }
  });

  it('does not suppress an empty continuation after its lookahead device revokes', async () => {
    const accountId = await createAccount();
    try {
      const devices: { id: string; token: string }[] = [];
      for (let index = 0; index <= pushDevicePageSize; index += 1) {
        const token = `push-empty-${randomUUID()}-${index}`;
        const inserted = await db.query<{ id: string }>(
          `INSERT INTO push_devices (account_id, platform, token, token_hash)
           VALUES ($1, 'android', $2, $3) RETURNING id`,
          [accountId, token, tokenHash(token)]
        );
        devices.push({ id: inserted.rows[0]!.id, token });
      }
      const notification = await db.query<{ id: string }>(
        `INSERT INTO notification_inbox (account_id, kind, title, body)
         VALUES ($1, 'account', 'Account update', 'Your account changed.') RETURNING id`,
        [accountId]
      );
      const notificationId = notification.rows[0]!.id;
      const sender = vi.fn(async (): Promise<PushSendResult> => 'failed');
      const deliver = createDelivery({
        db,
        logger: { info: vi.fn(), error: vi.fn() },
        pushSender: sender
      });

      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);
      await db.query(`UPDATE push_devices SET revoked_at = now() WHERE id = $1`, [
        devices.at(-1)!.id
      ]);
      await expect(processNextDelivery(db, deliver, notificationId)).resolves.toBe(true);

      expect(sender).toHaveBeenCalledTimes(pushDevicePageSize);
      const dispatch = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM push_dispatches WHERE notification_id = $1`,
        [notificationId]
      );
      expect(dispatch.rows).toEqual([{ count: '0' }]);
      const outbox = await db.query<{
        attempts: number;
        processed_at: Date | null;
        failed_at: Date | null;
      }>(
        `SELECT attempts, processed_at, failed_at FROM outbox_events
         WHERE topic = 'notification.created' AND aggregate_id = $1`,
        [notificationId]
      );
      expect(outbox.rows).toEqual([{ attempts: 1, processed_at: null, failed_at: null }]);
    } finally {
      await db.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    }
  });
});
