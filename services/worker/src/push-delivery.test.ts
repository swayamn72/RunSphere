import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import type { Logger } from '@runsphere/observability';
import {
  createFcmSender,
  createPushDelivery,
  pushDevicePageSize,
  readFcmCredentials,
  signServiceAccountJwt,
  type FetchLike,
  type PushMessage,
  type PushSendResult
} from './push-delivery.js';

const logger = (): Logger => ({ info: vi.fn(), error: vi.fn() });

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});

const credentials = {
  projectId: 'runsphere-test',
  clientEmail: 'push@runsphere-test.iam.gserviceaccount.com',
  privateKey
};

const response = (status: number, body = '{}') => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body
});

interface FakeRows {
  notification?: Record<string, unknown>[];
  dispatch?: Record<string, unknown>[];
  preferences?: Record<string, unknown>[];
  devices?: Record<string, unknown>[];
  sentToday?: number;
  failedThisRound?: number;
}

const fakeDatabase = (rows: FakeRows = {}) => {
  const statements: { sql: string; values: readonly unknown[] }[] = [];
  const query = vi.fn(async (sql: string, values: readonly unknown[] = []) => {
    statements.push({ sql, values });
    if (sql.includes('FROM notification_inbox'))
      return {
        rows: rows.notification ?? [
          {
            id: 'notification-1',
            account_id: 'account-1',
            kind: 'challenge_invite',
            deep_link: 'runsphere://play/challenges'
          }
        ]
      };
    if (sql.includes('SELECT decision FROM push_dispatches')) return { rows: rows.dispatch ?? [] };
    if (sql.includes('FROM notification_preferences')) return { rows: rows.preferences ?? [] };
    if (sql.includes('FROM push_devices'))
      return { rows: rows.devices ?? [{ id: 'device-1', token: 'token-1' }] };
    if (sql.includes("outcome = 'failed'"))
      return { rows: [{ count: String(rows.failedThisRound ?? 0) }] };
    if (sql.includes('count(*)')) return { rows: [{ count: String(rows.sentToday ?? 0) }] };
    return { rows: [] };
  });
  return {
    statements,
    query,
    db: { query } as unknown as Database,
    sql: () => statements.map((statement) => statement.sql).join('\n')
  };
};

describe('FCM credentials', () => {
  it('requires every field before claiming the provider is configured', () => {
    expect(readFcmCredentials({})).toBeUndefined();
    expect(
      readFcmCredentials({ FCM_PROJECT_ID: 'p', FCM_CLIENT_EMAIL: 'e@x', FCM_PRIVATE_KEY: '  ' })
    ).toBeUndefined();
  });

  it('restores newlines a private key picked up from environment escaping', () => {
    const parsed = readFcmCredentials({
      FCM_PROJECT_ID: 'p',
      FCM_CLIENT_EMAIL: 'e@x',
      FCM_PRIVATE_KEY: '-----BEGIN KEY-----\\nline\\n-----END KEY-----'
    });
    expect(parsed?.privateKey).toBe('-----BEGIN KEY-----\nline\n-----END KEY-----');
  });
});

describe('service-account assertion', () => {
  it('signs a scoped, audience-bound JWT the token endpoint will accept', () => {
    const [header, claims, signature] = signServiceAccountJwt(credentials, 1_000).split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT'
    });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: credentials.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_000,
      exp: 4_600
    });
    expect(signature).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('FCM sender', () => {
  const senderWith = (handler: FetchLike) =>
    createFcmSender(credentials, {
      fetchImpl: handler,
      now: () => new Date('2026-09-04T09:00:00.000Z')
    });

  it('sends an opaque inbox id with only a generic visible FCM alert', async () => {
    const calls: { url: string; body: string }[] = [];
    const send = senderWith(async (url, init) => {
      calls.push({ url, body: init.body });
      return url.includes('oauth2')
        ? response(200, JSON.stringify({ access_token: 'access-1', expires_in: 3600 }))
        : response(200);
    });

    await expect(
      send({ token: 'device-token', notificationId: 'n-1', deepLink: 'runsphere://play' })
    ).resolves.toBe('sent');

    const message = JSON.parse(calls[1]!.body) as {
      message: Record<string, unknown> & { data: Record<string, string> };
    };
    expect(calls[1]!.url).toContain('/v1/projects/runsphere-test/messages:send');
    expect(message.message.data).toEqual({
      notificationId: 'n-1',
      deepLink: 'runsphere://play'
    });
    expect(message.message.notification).toEqual({
      title: 'TURFR',
      body: 'You have a new TURFR update'
    });
    expect(calls[1]!.body).not.toContain('challenge_invite');
  });

  it('reuses one access token across sends and only exchanges once', async () => {
    let exchanges = 0;
    const send = senderWith(async (url) => {
      if (url.includes('oauth2')) {
        exchanges += 1;
        return response(200, JSON.stringify({ access_token: 'access-1', expires_in: 3600 }));
      }
      return response(200);
    });

    await send({ token: 'a', notificationId: 'n-1' });
    await send({ token: 'b', notificationId: 'n-2' });
    expect(exchanges).toBe(1);
  });

  it('reports a dead address separately from a transient failure', async () => {
    const results: PushSendResult[] = [];
    for (const [status, body] of [
      [
        404,
        JSON.stringify({
          error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] }
        })
      ],
      // FCM's answer for a token that was never valid or has been mangled.
      [
        400,
        JSON.stringify({
          error: {
            status: 'INVALID_ARGUMENT',
            message: 'The registration token is not a valid FCM registration token'
          }
        })
      ],
      [400, JSON.stringify({ error: { details: [{ errorCode: 'UNREGISTERED' }] } })],
      // INVALID_ARGUMENT about the message is our bug, not a dead device.
      [
        400,
        JSON.stringify({
          error: {
            status: 'INVALID_ARGUMENT',
            message: 'Invalid value at message.data[0].value'
          }
        })
      ],
      [400, JSON.stringify({ error: { status: 'QUOTA_EXCEEDED' } })],
      // A wrong project id or endpoint is a 404 too, for every device. It
      // must not revoke them: the app never sends an unchanged token again.
      [
        404,
        JSON.stringify({
          error: { status: 'NOT_FOUND', message: 'Requested entity was not found.' }
        })
      ],
      [404, '{}'],
      [503, '{}']
    ] as [number, string][]) {
      const send = senderWith(async (url) =>
        url.includes('oauth2')
          ? response(200, JSON.stringify({ access_token: 'access-1', expires_in: 3600 }))
          : response(status, body)
      );
      results.push(await send({ token: 'a', notificationId: 'n-1' }));
    }
    expect(results).toEqual([
      'unregistered',
      'unregistered',
      'unregistered',
      'failed',
      'failed',
      'failed',
      'failed',
      'failed'
    ]);
  });

  it('gives every call to Google a time limit', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const send = senderWith(async (url, init) => {
      signals.push(init.signal);
      return url.includes('oauth2')
        ? response(200, JSON.stringify({ access_token: 'access-1', expires_in: 3600 }))
        : response(200, '{}');
    });
    await send({ token: 'a', notificationId: 'n-1' });
    expect(signals).toHaveLength(2);
    for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('surfaces a token exchange failure rather than reporting a send', async () => {
    const send = senderWith(async () => response(401, 'denied'));
    await expect(send({ token: 'a', notificationId: 'n-1' })).rejects.toThrow(
      'push token exchange failed with status 401'
    );
  });
});

describe('push delivery handler', () => {
  const sent = vi.fn(async (): Promise<PushSendResult> => 'sent');

  it('leaves transactional email explicitly deferred', async () => {
    const database = fakeDatabase();
    const log = logger();
    await createPushDelivery({ db: database.db, sender: sent, logger: log })(
      'email.transactional',
      'email-1',
      {}
    );
    expect(database.query).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith('delivery.deferred', { topic: 'email.transactional' });
  });

  it('no-ops without provider credentials instead of failing the event', async () => {
    const database = fakeDatabase();
    const log = logger();
    await createPushDelivery({ db: database.db, logger: log })(
      'notification.created',
      'notification-1',
      {}
    );
    expect(database.query).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith('push.provider_unconfigured', {
      topic: 'notification.created'
    });
  });

  it('sends the notification id and deep link, and nothing else, to each device', async () => {
    const database = fakeDatabase({
      devices: [
        { id: 'device-1', token: 'token-1' },
        { id: 'device-2', token: 'token-2' }
      ]
    });
    const sender = vi.fn(async (_message: PushMessage): Promise<PushSendResult> => 'sent');
    await createPushDelivery({ db: database.db, sender, logger: logger() })(
      'notification.created',
      'notification-1',
      {}
    );
    expect(sender).toHaveBeenCalledTimes(2);
    expect(sender.mock.calls[0]![0]).toEqual({
      token: 'token-1',
      notificationId: 'notification-1',
      deepLink: 'runsphere://play/challenges'
    });
    const dispatch = database.statements.find((statement) =>
      statement.sql.includes('INSERT INTO push_dispatches')
    );
    expect(dispatch?.values).toEqual(['notification-1', 'account-1', 2]);
  });

  it('defers after a bounded device page without treating the page as a failure', async () => {
    const database = fakeDatabase({
      devices: Array.from({ length: pushDevicePageSize + 1 }, (_, index) => ({
        id: `device-${index + 1}`,
        token: `token-${index + 1}`
      }))
    });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'sent');

    await expect(
      createPushDelivery({ db: database.db, sender, logger: logger() })(
        'notification.created',
        'notification-1',
        {}
      )
    ).resolves.toBe('deferred');

    expect(sender).toHaveBeenCalledTimes(pushDevicePageSize);
    const page = database.statements.find((statement) =>
      statement.sql.includes('FROM push_devices')
    );
    expect(page?.sql).toContain('ORDER BY device.created_at, device.id');
    expect(page?.values).toEqual(['account-1', 'notification-1', 1, pushDevicePageSize + 1]);
    expect(database.sql()).toContain('push_dispatch_device_outcomes');
  });

  it('tries a healthy tail after more than five throwing pages before spending one retry round', async () => {
    let page = 0;
    const query = vi.fn(async (sql: string, _values: readonly unknown[] = []) => {
      if (sql.includes('FROM notification_inbox'))
        return {
          rows: [
            {
              id: 'notification-1',
              account_id: 'account-1',
              kind: 'challenge_invite',
              deep_link: null
            }
          ]
        };
      if (sql.includes('SELECT decision FROM push_dispatches')) return { rows: [] };
      if (sql.includes('FROM push_devices device')) {
        page += 1;
        if (page <= 5)
          return {
            rows: Array.from({ length: pushDevicePageSize + 1 }, (_, index) => ({
              id: `bad-${page}-${index}`,
              token: `bad-${page}-${index}`
            }))
          };
        return { rows: [{ id: 'tail', token: 'tail' }] };
      }
      if (sql.includes('FROM notification_preferences')) return { rows: [] };
      if (sql.includes("outcome = 'failed'")) return { rows: [{ count: '15' }] };
      if (sql.includes('count(*)')) return { rows: [{ count: '0' }] };
      return { rows: [] };
    });
    const sender = vi.fn(async (message: PushMessage): Promise<PushSendResult> => {
      if (message.token === 'tail') return 'sent';
      throw new Error('provider transport failure');
    });
    const deliver = createPushDelivery({
      db: { query } as unknown as Database,
      sender,
      logger: logger()
    });

    for (let currentPage = 0; currentPage < 5; currentPage += 1)
      await expect(
        deliver('notification.created', 'notification-1', {}, { attempt: 1 })
      ).resolves.toBe('deferred');
    await expect(
      deliver('notification.created', 'notification-1', {}, { attempt: 1 })
    ).rejects.toThrow('push delivery failed for 15 device(s) in round 1');

    expect(sender.mock.calls.map(([message]) => message.token)).toContain('tail');
    const deviceQueries = query.mock.calls.filter(([sql]) =>
      sql.includes('FROM push_devices device')
    );
    expect(deviceQueries).toHaveLength(6);
    expect(deviceQueries.every(([, values]) => values?.[2] === 1)).toBe(true);
  });

  it('does not suppress an unregistered final page when earlier sender failures remain', async () => {
    const statements: string[] = [];
    let page = 0;
    const query = vi.fn(async (sql: string) => {
      statements.push(sql);
      if (sql.includes('FROM notification_inbox'))
        return {
          rows: [
            {
              id: 'notification-1',
              account_id: 'account-1',
              kind: 'challenge_invite',
              deep_link: null
            }
          ]
        };
      if (sql.includes('SELECT decision FROM push_dispatches')) return { rows: [] };
      if (sql.includes('FROM push_devices device')) {
        page += 1;
        return page === 1
          ? {
              rows: Array.from({ length: pushDevicePageSize + 1 }, (_, index) => ({
                id: `failed-${index}`,
                token: `failed-${index}`
              }))
            }
          : { rows: [{ id: 'expired', token: 'expired' }] };
      }
      if (sql.includes('FROM notification_preferences')) return { rows: [] };
      if (sql.includes("outcome = 'failed'")) return { rows: [{ count: '3' }] };
      if (sql.includes('count(*)')) return { rows: [{ count: '0' }] };
      return { rows: [] };
    });
    const sender = vi.fn(async (message: PushMessage): Promise<PushSendResult> => {
      if (message.token === 'expired') return 'unregistered';
      throw new Error('provider transport failure');
    });
    const deliver = createPushDelivery({
      db: { query } as unknown as Database,
      sender,
      logger: logger()
    });

    await expect(
      deliver('notification.created', 'notification-1', {}, { attempt: 1 })
    ).resolves.toBe('deferred');
    await expect(
      deliver('notification.created', 'notification-1', {}, { attempt: 1 })
    ).rejects.toThrow('push delivery failed for 3 device(s) in round 1');

    expect(statements.join('\n')).not.toContain("'suppressed', 'no_devices'");
  });

  it.each(['push is disabled', 'quiet hours begin'])(
    'stops remaining pages when %s after a partial success',
    async (policy) => {
      let dispatchSent = false;
      let preferencesRead = 0;
      const query = vi.fn(async (sql: string) => {
        if (sql.includes('FROM notification_inbox'))
          return {
            rows: [
              {
                id: 'notification-1',
                account_id: 'account-1',
                kind: 'challenge_invite',
                deep_link: null
              }
            ]
          };
        if (sql.includes('SELECT decision FROM push_dispatches'))
          return { rows: dispatchSent ? [{ decision: 'sent' }] : [] };
        if (sql.includes('SELECT 1 AS one FROM push_dispatch_device_outcomes'))
          return { rows: [{ one: 1 }] };
        if (sql.includes('FROM push_devices device'))
          return {
            rows: dispatchSent
              ? [{ id: 'device-2', token: 'token-2' }]
              : [
                  { id: 'device-1', token: 'token-1' },
                  { id: 'device-2', token: 'token-2' }
                ]
          };
        if (sql.includes('FROM notification_preferences')) {
          preferencesRead += 1;
          return {
            rows: [
              {
                categories: {
                  friends: true,
                  challenges: preferencesRead === 1 || policy === 'quiet hours begin',
                  clubs: true,
                  competitions: true,
                  account: true,
                  marketing: false
                },
                quiet_hours:
                  preferencesRead === 1 || policy === 'push is disabled'
                    ? null
                    : { start: '00:00', end: '23:59', timezone: 'UTC' },
                max_per_day: 50,
                channels: {
                  push: preferencesRead === 1 || policy === 'quiet hours begin',
                  email: false
                }
              }
            ]
          };
        }
        if (sql.includes('count(*)')) return { rows: [{ count: '0' }] };
        if (sql.includes('INSERT INTO push_dispatches')) dispatchSent = true;
        return { rows: [] };
      });
      const results: PushSendResult[] = ['sent', 'failed'];
      const sender = vi.fn(async (): Promise<PushSendResult> => results.shift() ?? 'sent');
      const deliver = createPushDelivery({
        db: { query } as unknown as Database,
        sender,
        logger: logger()
      });

      await expect(
        deliver('notification.created', 'notification-1', {}, { attempt: 1 })
      ).rejects.toThrow('push delivery failed for 1 device(s)');
      await expect(
        deliver('notification.created', 'notification-1', {}, { attempt: 2 })
      ).resolves.toBeUndefined();

      expect(preferencesRead).toBe(2);
      expect(sender).toHaveBeenCalledTimes(2);
    }
  );

  it('retries only the transiently failed device after a sibling succeeds', async () => {
    const statements: { sql: string; values: readonly unknown[] }[] = [];
    let firstAttempt = true;
    let hasSentDispatch = false;
    const query = vi.fn(async (sql: string, values: readonly unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes('FROM notification_inbox'))
        return {
          rows: [
            {
              id: 'notification-1',
              account_id: 'account-1',
              kind: 'challenge_invite',
              deep_link: null
            }
          ]
        };
      if (sql.includes('SELECT decision FROM push_dispatches'))
        return { rows: hasSentDispatch ? [{ decision: 'sent' }] : [] };
      if (sql.includes('SELECT 1 AS one FROM push_dispatch_device_outcomes'))
        return { rows: hasSentDispatch ? [{ one: 1 }] : [] };
      if (sql.includes('FROM push_devices'))
        return {
          rows: firstAttempt
            ? [
                { id: 'device-1', token: 'token-1' },
                { id: 'device-2', token: 'token-2' }
              ]
            : [{ id: 'device-2', token: 'token-2' }]
        };
      if (sql.includes('FROM notification_preferences')) return { rows: [] };
      if (sql.includes('count(*)')) return { rows: [{ count: '0' }] };
      if (sql.includes('INSERT INTO push_dispatches')) hasSentDispatch = true;
      return { rows: [] };
    });
    const results: PushSendResult[] = ['sent', 'failed', 'sent'];
    const sender = vi.fn(async (_message: PushMessage): Promise<PushSendResult> =>
      results.shift()!
    );
    const deliver = createPushDelivery({
      db: { query } as unknown as Database,
      sender,
      logger: logger()
    });

    await expect(deliver('notification.created', 'notification-1', {})).rejects.toThrow(
      'push delivery failed for 1 device(s)'
    );
    firstAttempt = false;
    await expect(
      deliver('notification.created', 'notification-1', {}, { attempt: 2 })
    ).resolves.toBeUndefined();

    expect(sender.mock.calls.map(([message]) => message.token)).toEqual([
      'token-1',
      'token-2',
      'token-2'
    ]);
    expect(
      statements
        .filter((statement) => statement.sql.includes('INSERT INTO push_dispatch_device_outcomes'))
        .map((statement) => statement.values)
    ).toEqual([
      ['notification-1', 'device-1', 1],
      ['notification-1', 'device-2', 1],
      ['notification-1', 'device-2', 2]
    ]);
  });

  it('does not push a second time for a notification already dispatched', async () => {
    const database = fakeDatabase({ dispatch: [{ decision: 'sent' }] });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'sent');
    await createPushDelivery({ db: database.db, sender, logger: logger() })(
      'notification.created',
      'notification-1',
      {}
    );
    expect(sender).not.toHaveBeenCalled();
    expect(database.sql()).not.toContain('INSERT INTO push_dispatches');
  });

  it('skips a notification an account erasure already removed', async () => {
    const database = fakeDatabase({ notification: [] });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'sent');
    await createPushDelivery({ db: database.db, sender, logger: logger() })(
      'notification.created',
      'gone',
      {}
    );
    expect(sender).not.toHaveBeenCalled();
    expect(database.sql()).not.toContain('INSERT INTO push_dispatches');
  });

  it('records a suppression with its reason when the category is switched off', async () => {
    const database = fakeDatabase({
      preferences: [
        {
          categories: {
            friends: true,
            challenges: false,
            clubs: true,
            competitions: true,
            account: true,
            marketing: false
          },
          quiet_hours: null,
          max_per_day: 50,
          channels: { push: true, email: false }
        }
      ]
    });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'sent');
    const log = logger();
    await createPushDelivery({ db: database.db, sender, logger: log })(
      'notification.created',
      'notification-1',
      {}
    );
    expect(sender).not.toHaveBeenCalled();
    const dispatch = database.statements.find((statement) =>
      statement.sql.includes('INSERT INTO push_dispatches')
    );
    expect(dispatch?.values).toEqual([
      'notification-1',
      'account-1',
      'suppressed',
      'category_off',
      0
    ]);
    expect(log.info).toHaveBeenCalledWith('push.suppressed', {
      notificationId: 'notification-1',
      reason: 'category_off'
    });
  });

  it('suppresses once the account has reached its own daily cap', async () => {
    const database = fakeDatabase({
      preferences: [
        {
          categories: {
            friends: true,
            challenges: true,
            clubs: true,
            competitions: true,
            account: true,
            marketing: false
          },
          quiet_hours: null,
          max_per_day: 3,
          channels: { push: true, email: false }
        }
      ],
      sentToday: 3
    });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'sent');
    await createPushDelivery({ db: database.db, sender, logger: logger() })(
      'notification.created',
      'notification-1',
      {}
    );
    expect(sender).not.toHaveBeenCalled();
    const dispatch = database.statements.find((statement) =>
      statement.sql.includes('INSERT INTO push_dispatches')
    );
    expect(dispatch?.values.slice(2)).toEqual(['suppressed', 'daily_cap', 0]);
  });

  it('revokes a dead address and records the notification as undeliverable', async () => {
    const database = fakeDatabase();
    const sender = vi.fn(async (): Promise<PushSendResult> => 'unregistered');
    await createPushDelivery({ db: database.db, sender, logger: logger() })(
      'notification.created',
      'notification-1',
      {}
    );
    const revoke = database.statements.find((statement) =>
      statement.sql.includes('UPDATE push_devices SET revoked_at')
    );
    expect(revoke?.sql).toContain("revoke_reason = 'provider_unregistered'");
    expect(revoke?.values).toEqual(['device-1']);
    const dispatch = database.statements.find((statement) =>
      statement.sql.includes('INSERT INTO push_dispatches')
    );
    expect(dispatch?.values.slice(2)).toEqual(['suppressed', 'no_devices', 0]);
  });

  it('throws on a transient failure so the outbox retries, writing no dispatch row', async () => {
    const database = fakeDatabase({ failedThisRound: 1 });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'failed');
    await expect(
      createPushDelivery({ db: database.db, sender, logger: logger() })(
        'notification.created',
        'notification-1',
        {}
      )
    ).rejects.toThrow('push delivery failed for 1 device(s)');
    expect(database.sql()).not.toContain('INSERT INTO push_dispatches');
  });

  it('counts the cap window from the account zone when quiet hours declare one', async () => {
    const database = fakeDatabase({
      preferences: [
        {
          categories: {
            friends: true,
            challenges: true,
            clubs: true,
            competitions: true,
            account: true,
            marketing: false
          },
          quiet_hours: { start: '22:00', end: '07:00', timezone: 'UTC' },
          max_per_day: 50,
          channels: { push: true, email: false }
        }
      ]
    });
    await createPushDelivery({
      db: database.db,
      sender: sent,
      logger: logger(),
      now: () => new Date('2026-09-04T09:00:00.000Z')
    })('notification.created', 'notification-1', {});
    const counted = database.statements.find((statement) =>
      statement.sql.includes('count(*)::text AS count FROM push_dispatches')
    );
    expect(counted?.values[1]).toBe('2026-09-04T00:00:00.000Z');
  });

  it('holds a push inside the account quiet hours without touching the inbox row', async () => {
    const database = fakeDatabase({
      preferences: [
        {
          categories: {
            friends: true,
            challenges: true,
            clubs: true,
            competitions: true,
            account: true,
            marketing: false
          },
          quiet_hours: { start: '22:00', end: '07:00', timezone: 'UTC' },
          max_per_day: 50,
          channels: { push: true, email: false }
        }
      ]
    });
    const sender = vi.fn(async (): Promise<PushSendResult> => 'sent');
    await createPushDelivery({
      db: database.db,
      sender,
      logger: logger(),
      now: () => new Date('2026-09-04T23:30:00.000Z')
    })('notification.created', 'notification-1', {});
    expect(sender).not.toHaveBeenCalled();
    expect(database.sql()).not.toContain('UPDATE notification_inbox');
    const dispatch = database.statements.find((statement) =>
      statement.sql.includes('INSERT INTO push_dispatches')
    );
    expect(dispatch?.values.slice(2)).toEqual(['suppressed', 'quiet_hours', 0]);
  });
});
