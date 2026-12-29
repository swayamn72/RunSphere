import { createSign } from 'node:crypto';
import type { Database } from '@runsphere/db';
import type { Logger } from '@runsphere/observability';
import {
  defaultNotificationPreferences,
  notificationCategoriesFrom,
  pushCapWindowStart,
  pushDeliveryDecision,
  type NotificationKind,
  type NotificationPreferences,
  type PushDeliveryReason
} from '@runsphere/domain';

/**
 * Push delivery for `notification.created` (ADR-0009).
 *
 * The durable inbox row is already written and is the source of truth. A push
 * is only a wake-up: the message carries the notification id and the safe deep
 * link that inbox row already stores, and nothing else. Titles, bodies, scores,
 * coordinates, and friend identities never reach the provider, so a push
 * transport that logs its traffic leaks no personal data.
 *
 * Whether to send at all is a pure decision in `@runsphere/domain`, recorded in
 * `push_dispatches` with the same reason vocabulary, so "why did I not get a
 * push" is answerable from one table.
 */

export const NOTIFICATION_TOPIC = 'notification.created';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const ACCESS_TOKEN_LIFETIME_SECONDS = 3_600;
// Refresh a little early so a token cannot expire between mint and send.
const ACCESS_TOKEN_SKEW_MS = 60_000;

export interface FcmCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface PushMessage {
  token: string;
  notificationId: string;
  deepLink?: string;
}

/**
 * `unregistered` is deliberately distinct from `failed`: the first means the
 * address is permanently dead and must be revoked, the second is transient and
 * must be retried under the outbox attempt budget.
 */
export type PushSendResult = 'sent' | 'unregistered' | 'failed';
export type PushSender = (message: PushMessage) => Promise<PushSendResult>;

/**
 * How long one call to Google may take. The worker drains its queues one job
 * at a time, so a provider that accepts a connection and never answers would
 * otherwise hold every run behind it at "checking" for fetch's default of
 * about five minutes. A timeout is an ordinary failed try and is retried.
 */
export const PROVIDER_TIMEOUT_MS = 10_000;
/** Three sequential FCM sends keep one delivery job at roughly 30–40 seconds. */
export const pushDevicePageSize = 3;

export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * Credentials are all or nothing. A half-configured provider would fail every
 * event until the attempt budget burned out, permanently marking deliverable
 * notifications as failed.
 */
export const readFcmCredentials = (environment: NodeJS.ProcessEnv): FcmCredentials | undefined => {
  const projectId = environment.FCM_PROJECT_ID?.trim();
  const clientEmail = environment.FCM_CLIENT_EMAIL?.trim();
  // Service-account keys are commonly carried through env with escaped newlines.
  const privateKey = environment.FCM_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (!projectId || !clientEmail || !privateKey) return undefined;
  return { projectId, clientEmail, privateKey };
};

const base64Url = (value: Buffer | string): string =>
  (typeof value === 'string' ? Buffer.from(value) : value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Signed service-account assertion, so no third-party auth library is needed. */
export const signServiceAccountJwt = (credentials: FcmCredentials, issuedAt: number): string => {
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(
    JSON.stringify({
      iss: credentials.clientEmail,
      scope: FCM_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + ACCESS_TOKEN_LIFETIME_SECONDS
    })
  );
  const signature = createSign('RSA-SHA256')
    .update(`${header}.${claims}`)
    .sign(credentials.privateKey);
  return `${header}.${claims}.${base64Url(signature)}`;
};

export interface FcmSenderOptions {
  fetchImpl?: FetchLike;
  now?: () => Date;
}

/** Whether an FCM error body is about the registration token rather than the message. */
export const isDeadTokenError = (body: string): boolean =>
  /UNREGISTERED/.test(body) || /registration token is not a valid/i.test(body);

/**
 * FCM HTTP v1 sender. It carries an opaque inbox id for navigation and a
 * generic visible notification. The provider never receives inbox text,
 * scores, coordinates, or identities.
 */
export const createFcmSender = (
  credentials: FcmCredentials,
  options: FcmSenderOptions = {}
): PushSender => {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const now = options.now ?? (() => new Date());
  let accessToken: { value: string; expiresAt: number } | undefined;

  const currentAccessToken = async (): Promise<string> => {
    const instant = now().getTime();
    if (accessToken && accessToken.expiresAt - ACCESS_TOKEN_SKEW_MS > instant)
      return accessToken.value;
    const assertion = signServiceAccountJwt(credentials, Math.floor(instant / 1000));
    const response = await fetchImpl(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      }).toString(),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`push token exchange failed with status ${response.status}`);
    const body = JSON.parse(await response.text()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!body.access_token) throw new Error('push token exchange returned no access token');
    accessToken = {
      value: body.access_token,
      expiresAt: instant + (body.expires_in ?? ACCESS_TOKEN_LIFETIME_SECONDS) * 1000
    };
    return accessToken.value;
  };

  return async (message) => {
    const token = await currentAccessToken();
    const response = await fetchImpl(
      `https://fcm.googleapis.com/v1/projects/${credentials.projectId}/messages:send`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          message: {
            token: message.token,
            // The provider renders this fixed generic alert only. The client
            // reads the inbox entry by id; no inbox text reaches FCM.
            data: {
              notificationId: message.notificationId,
              ...(message.deepLink ? { deepLink: message.deepLink } : {})
            },
            notification: {
              title: 'TURFR',
              body: 'You have a new TURFR update'
            },
            android: { priority: 'HIGH' }
          }
        }),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
      }
    );
    if (response.ok) return 'sent';
    // A 404 or 400 whose body says UNREGISTERED, or that the token itself is
    // bad, means the device is gone for good. Anything else is about our
    // request: a 404 from a wrong project id or endpoint, or a 400
    // INVALID_ARGUMENT about the message. Treating those as "unregistered"
    // would revoke every device we tried while the mistake lasted, and the
    // app never registers a token it already sent.
    if (response.status === 404 || response.status === 400) {
      const body = await response.text();
      return isDeadTokenError(body) ? 'unregistered' : 'failed';
    }
    return 'failed';
  };
};

/** A handler can yield durable continuation work without marking an outbox try failed. */
export type DeliveryOutcome = 'deferred';
export interface DeliveryContext {
  /** The claimed outbox attempt, which identifies the durable device delivery round. */
  readonly attempt: number;
}
export type DeliveryHandler = (
  topic: string,
  aggregateId: string,
  payload: unknown,
  context?: DeliveryContext
) => Promise<void | DeliveryOutcome>;

export interface PushDeliveryDeps {
  db: Database;
  /** Absent until FCM credentials are configured; the handler then no-ops. */
  sender?: PushSender;
  logger: Logger;
  now?: () => Date;
}

interface NotificationRow {
  id: string;
  account_id: string;
  kind: NotificationKind;
  deep_link: string | null;
}

interface PreferencesRow {
  categories: unknown;
  quiet_hours: unknown;
  max_per_day: number;
  channels: unknown;
  marketing_consent?: boolean;
}

const preferencesFromRow = (row: PreferencesRow | undefined): NotificationPreferences => {
  if (!row) return defaultNotificationPreferences();
  const preferences: NotificationPreferences = {
    categories: notificationCategoriesFrom(row.categories),
    maxPerDay: row.max_per_day,
    channels: row.channels as NotificationPreferences['channels'],
    // Push delivery never consults campaign consent — it is here only because
    // the two share one preferences shape — so an unselected column reads as
    // "not given", which is also its default.
    marketingConsent: row.marketing_consent ?? false
  };
  if (row.quiet_hours)
    preferences.quietHours = row.quiet_hours as NonNullable<NotificationPreferences['quietHours']>;
  return preferences;
};

const recordSuppressedDispatch = (
  db: Database,
  notificationId: string,
  accountId: string,
  reason: PushDeliveryReason,
  deviceCount = 0
): Promise<unknown> =>
  db.query(
    `INSERT INTO push_dispatches (notification_id, account_id, decision, reason, device_count)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (notification_id) DO NOTHING`,
    [notificationId, accountId, 'suppressed', reason, deviceCount]
  );

/** A notification can succeed one device at a time across outbox retries. */
const recordSentDispatch = (
  db: Database,
  notificationId: string,
  accountId: string,
  deviceCount: number
): Promise<unknown> =>
  db.query(
    `INSERT INTO push_dispatches (notification_id, account_id, decision, reason, device_count)
     VALUES ($1, $2, 'sent', 'ok', $3)
     ON CONFLICT (notification_id) DO UPDATE
       SET device_count = push_dispatches.device_count + EXCLUDED.device_count
       WHERE push_dispatches.decision = 'sent'`,
    [notificationId, accountId, deviceCount]
  );

/**
 * Builds the worker's delivery handler. Transactional email stays deferred:
 * this milestone wires push only, and an explicit deferral is more honest than
 * silently dropping an email event.
 */
export const createPushDelivery = ({
  db,
  sender,
  logger,
  now = () => new Date()
}: PushDeliveryDeps): DeliveryHandler => {
  return async (topic, aggregateId, _payload, context) => {
    if (topic !== NOTIFICATION_TOPIC) {
      logger.info('delivery.deferred', { topic });
      return;
    }
    if (!sender) {
      logger.info('push.provider_unconfigured', { topic });
      return;
    }
    const notification = await db.query<NotificationRow>(
      'SELECT id, account_id, kind, deep_link FROM notification_inbox WHERE id = $1',
      [aggregateId]
    );
    const row = notification.rows[0];
    // The inbox row can be gone by the time delivery runs — an erased account
    // cascades it away — and there is then nobody to wake.
    if (!row) {
      logger.info('push.notification_absent', { notificationId: aggregateId });
      return;
    }

    const already = await db.query<{ decision: 'sent' | 'suppressed' }>(
      'SELECT decision FROM push_dispatches WHERE notification_id = $1',
      [row.id]
    );
    if (already.rows[0]?.decision === 'suppressed') return;
    // Dispatch rows written before per-device accounting have no outcomes; do
    // not revive them on an accidental replay. A current partial delivery has
    // at least one recorded outcome and may continue with its missing devices.
    if (already.rows[0]?.decision === 'sent') {
      const outcomes = await db.query<{ one: number }>(
        'SELECT 1 AS one FROM push_dispatch_device_outcomes WHERE notification_id = $1 LIMIT 1',
        [row.id]
      );
      if (!outcomes.rows[0]) return;
    }

    // A worker attempt is one delivery round. Every active address gets one
    // bounded page try in that round before a transient failure spends an
    // outbox retry. Failed outcomes retain the round across deferred pages and
    // crashes; terminal sent/unregistered outcomes never re-enter the queue.
    const deliveryRound = context?.attempt ?? 1;
    const candidates = await db.query<{ id: string; token: string }>(
      `SELECT device.id, device.token FROM push_devices device
       LEFT JOIN push_dispatch_device_outcomes outcome
         ON outcome.notification_id = $2 AND outcome.device_id = device.id
       WHERE device.account_id = $1 AND device.revoked_at IS NULL
         AND (outcome.notification_id IS NULL
           OR (outcome.outcome = 'failed' AND outcome.attempted_round < $3))
       ORDER BY device.created_at, device.id
       LIMIT $4`,
      [row.account_id, row.id, deliveryRound, pushDevicePageSize + 1]
    );
    const hasMore = candidates.rows.length > pushDevicePageSize;
    const devices = candidates.rows.slice(0, pushDevicePageSize);
    // An empty continuation can follow a sign-out/revocation of the lookahead
    // device. Do not let no_devices acknowledge transient failures that an
    // earlier page already recorded in this same round.
    const failedThisRound = hasMore
      ? 0
      : Number(
          (
            await db.query<{ count: string }>(
              `SELECT count(*)::text AS count FROM push_dispatch_device_outcomes
               WHERE notification_id = $1 AND outcome = 'failed' AND attempted_round = $2`,
              [row.id, deliveryRound]
            )
          ).rows[0]?.count ?? 0
        );
    if (devices.length === 0 && failedThisRound > 0)
      throw new Error(
        `push delivery failed for ${failedThisRound} device(s) in round ${deliveryRound}`
      );
    // Policy is live on every page/retry. Once a dispatch was admitted, its own
    // row must not consume the cap and strand its remaining devices.
    const preferenceRows = await db.query<PreferencesRow>(
      `SELECT categories, quiet_hours, max_per_day, channels
       FROM notification_preferences WHERE account_id = $1`,
      [row.account_id]
    );
    const preferences = preferencesFromRow(preferenceRows.rows[0]);
    const instant = now();
    const sentToday = already.rows[0]
      ? 0
      : Number(
          (
            await db.query<{ count: string }>(
              `SELECT count(*)::text AS count FROM push_dispatches
               WHERE account_id = $1 AND decision = 'sent' AND dispatched_at >= $2`,
              [row.account_id, pushCapWindowStart(preferences, instant).toISOString()]
            )
          ).rows[0]?.count ?? 0
        );
    const decision = pushDeliveryDecision({
      kind: row.kind,
      preferences,
      deviceCount: devices.length,
      sentToday,
      now: instant
    });
    // A previously admitted dispatch owns one cap slot; only a changed channel,
    // category, or quiet-hours policy may stop its remaining device pages.
    const shouldStop =
      !decision.deliver &&
      (!already.rows[0] || (decision.reason !== 'daily_cap' && decision.reason !== 'no_devices'));
    if (shouldStop) {
      if (!already.rows[0])
        await recordSuppressedDispatch(db, row.id, row.account_id, decision.reason);
      logger.info('push.suppressed', { notificationId: row.id, reason: decision.reason });
      return;
    }

    let delivered = 0;
    let unregistered = 0;
    let failed = 0;
    const recordFailedDevice = async (deviceId: string): Promise<void> => {
      failed += 1;
      // Keep this await outside a sender catch: a database failure must retain
      // normal outbox failure semantics rather than pretending this device was
      // durably attempted.
      await db.query(
        `INSERT INTO push_dispatch_device_outcomes
           (notification_id, device_id, outcome, attempted_round)
         VALUES ($1, $2, 'failed', $3)
         ON CONFLICT (notification_id, device_id) DO UPDATE
           SET outcome = 'failed', attempted_round = EXCLUDED.attempted_round, recorded_at = now()
           WHERE push_dispatch_device_outcomes.outcome = 'failed'`,
        [row.id, deviceId, deliveryRound]
      );
    };
    for (const device of devices) {
      let result: PushSendResult;
      try {
        result = await sender({
          token: device.token,
          notificationId: row.id,
          ...(row.deep_link ? { deepLink: row.deep_link } : {})
        });
      } catch {
        // Fetch, timeout, OAuth, and provider transport errors are transient
        // per-device outcomes. Persisting them lets this page continue to an
        // untouched tail instead of burning the whole outbox attempt.
        await recordFailedDevice(device.id);
        continue;
      }
      if (result === 'sent') {
        delivered += 1;
        await db.query(
          `INSERT INTO push_dispatch_device_outcomes
             (notification_id, device_id, outcome, attempted_round)
           VALUES ($1, $2, 'sent', $3)
           ON CONFLICT (notification_id, device_id) DO UPDATE
             SET outcome = 'sent', attempted_round = EXCLUDED.attempted_round, recorded_at = now()`,
          [row.id, device.id, deliveryRound]
        );
      } else if (result === 'unregistered') {
        unregistered += 1;
        await db.query(
          `INSERT INTO push_dispatch_device_outcomes
             (notification_id, device_id, outcome, attempted_round)
           VALUES ($1, $2, 'unregistered', $3)
           ON CONFLICT (notification_id, device_id) DO UPDATE
             SET outcome = 'unregistered', attempted_round = EXCLUDED.attempted_round, recorded_at = now()`,
          [row.id, device.id, deliveryRound]
        );
        await db.query(
          `UPDATE push_devices SET revoked_at = now(), revoke_reason = 'provider_unregistered'
           WHERE id = $1 AND revoked_at IS NULL`,
          [device.id]
        );
      } else await recordFailedDevice(device.id);
    }

    // Every address turned out to be permanently gone: record a suppression
    // rather than a send of zero, so the audit row stays truthful. `failed`
    // covers this page; the durable count covers an earlier deferred page.
    if (delivered === 0 && failed === 0 && failedThisRound === 0 && !hasMore && !already.rows[0]) {
      await recordSuppressedDispatch(db, row.id, row.account_id, 'no_devices');
      logger.info('push.addresses_expired', { notificationId: row.id, unregistered });
      return;
    }
    if (delivered > 0) await recordSentDispatch(db, row.id, row.account_id, delivered);
    // Continue a full round even when this page failed. Only its final page
    // decides whether the whole round was transiently unsuccessful.
    if (hasMore) {
      logger.info('push.deferred', {
        notificationId: row.id,
        delivered,
        unregistered,
        remaining: 'device_page'
      });
      return 'deferred';
    }
    if (failed > 0) throw new Error(`push delivery failed for ${failed} device(s)`);
    if (failedThisRound > 0)
      throw new Error(
        `push delivery failed for ${failedThisRound} device(s) in round ${deliveryRound}`
      );
    logger.info('push.sent', { notificationId: row.id, delivered, unregistered, failed });
  };
};
