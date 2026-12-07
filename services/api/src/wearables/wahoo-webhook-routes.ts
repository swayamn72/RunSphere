import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Database } from '@runsphere/db';
import { WEARABLE_IMPORT_TOPIC } from './polar-webhook-routes.js';
import { namedUuid } from './providers.js';
import { WAHOO_OUTDOOR_RUN_TYPES } from './wahoo.js';

/**
 * `POST /v1/webhooks/wahoo`: Wahoo telling TURFR a runner has a new workout
 * summary (ADR-0020 phase 4). Answers fast and leaves the work to the
 * worker's `wearable.import` job, as Polar's does.
 *
 * Wahoo doesn't sign notices. Each carries the `webhook_token` set on the app
 * in Wahoo's portal (`WAHOO_WEBHOOK_TOKEN`), and Wahoo's docs say to ignore
 * any without it. Nothing else in a notice is trusted: the run is fetched
 * from Wahoo with the runner's own token. Wahoo retries anything but a 200
 * (after 30 minutes, 4, 24 and 72 hours), so notices TURFR doesn't want
 * (not an outdoor run, an unknown Wahoo user) are answered 200 and dropped.
 */

const MAX_NOTICE_BYTES = 64 * 1024;

export interface WahooWebhookDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  /** Unset until the owner sets the app's webhook token; then every notice is refused. */
  webhookToken: string | undefined;
}

/** Equal-time comparison of the notice's token with ours, whatever their lengths. */
export const wahooTokenMatches = (expected: string, given: unknown): boolean => {
  if (typeof given !== 'string' || given.length === 0) return false;
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(expected), digest(given));
};

interface WahooNotice {
  event_type?: unknown;
  webhook_token?: unknown;
  user?: { id?: unknown } | null;
  workout_summary?: {
    file?: { url?: unknown } | null;
    workout?: { id?: unknown; workout_type_id?: unknown } | null;
  } | null;
}

const idText = (value: unknown): string | undefined =>
  (typeof value === 'number' && Number.isSafeInteger(value)) ||
  (typeof value === 'string' && value.length > 0 && value.length <= 200)
    ? String(value)
    : undefined;

export const registerWahooWebhookRoutes = ({
  routes,
  database,
  webhookToken
}: WahooWebhookDeps) => {
  routes.post<{ Body: WahooNotice }>(
    '/v1/webhooks/wahoo',
    { bodyLimit: MAX_NOTICE_BYTES },
    async (request, reply) => {
      if (!database || !webhookToken) return reply.code(503).send();
      const notice = request.body;
      if (
        !notice ||
        typeof notice !== 'object' ||
        !wahooTokenMatches(webhookToken, notice.webhook_token)
      ) {
        request.log.warn({ provider: 'wahoo' }, 'wearable.webhook_bad_signature');
        return reply.code(401).send();
      }
      if (notice.event_type !== 'workout_summary') return reply.code(200).send();

      const workout = notice.workout_summary?.workout;
      const wahooUser = idText(notice.user?.id);
      const workoutId = idText(workout?.id);
      if (!wahooUser || !workoutId) return reply.code(400).send();
      if (
        typeof workout?.workout_type_id !== 'number' ||
        !WAHOO_OUTDOOR_RUN_TYPES.has(workout.workout_type_id)
      )
        return reply.code(200).send();
      // No file yet: Wahoo sends the summary again once it has one. Queuing
      // now would settle the job as gone, and the later notice, which has the
      // same dedupe key, would then be dropped with the run.
      if (typeof notice.workout_summary?.file?.url !== 'string') return reply.code(200).send();

      const connection = await database.query<{ id: string; grant_id: string; account_id: string }>(
        `SELECT id, grant_id, account_id FROM wearable_connections
         WHERE provider = 'wahoo' AND provider_user_id = $1`,
        [wahooUser]
      );
      const found = connection.rows[0];
      if (!found) return reply.code(200).send();

      // Wahoo sends a summary again when its file changes; one job per workout.
      await database.query(
        `INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ($1, $2, $3)
         ON CONFLICT (topic, aggregate_id) WHERE topic = 'wearable.import' DO NOTHING`,
        [
          WEARABLE_IMPORT_TOPIC,
          namedUuid(`wahoo:${found.id}:${workoutId}`),
          JSON.stringify({
            provider: 'wahoo',
            connectionId: found.id,
            grantId: found.grant_id,
            accountId: found.account_id,
            runId: workoutId
          })
        ]
      );
      return reply.code(200).send();
    }
  );
};
