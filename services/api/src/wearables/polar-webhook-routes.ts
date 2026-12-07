import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Database } from '@runsphere/db';
import { namedUuid } from './providers.js';
import { WEARABLE_IMPORT_TOPIC } from './wearable-import.js';

export { WEARABLE_IMPORT_TOPIC };

/**
 * `POST /v1/webhooks/polar`: Polar telling TURFR a runner has a new
 * exercise (ADR-0020 step 5b). Answers fast and leaves the work to the
 * worker's `wearable.import` job.
 *
 * Polar signs each notice with HMAC-SHA256 under the secret it gave once,
 * when the webhook was created (`POLAR_WEBHOOK_SECRET`), hex-encoded in
 * `Polar-Webhook-Signature`. It is checked over the raw bytes as received.
 * The `PING` Polar sends while creating the webhook arrives before anyone has
 * that secret, so it is answered 200 unchecked, and does nothing.
 *
 * Nothing in a notice is trusted beyond "look at this exercise": the run is
 * fetched from Polar with the runner's own token. Notices for an unknown
 * Polar user (disconnected, or never connected) are answered 200 and dropped,
 * or Polar would keep resending them.
 */

/** Larger than any notice Polar documents; anything bigger isn't one. */
const MAX_NOTICE_BYTES = 16 * 1024;

export interface PolarWebhookDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  /** Unset until the owner has created the webhook; then every notice but `PING` is refused. */
  webhookSecret: string | undefined;
}

export const polarSignatureMatches = (secret: string, body: Buffer, signature: string) => {
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(signature.trim(), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/** A PING does nothing, so taking it unsigned costs nothing. */
const isPing = (body: unknown) => {
  if (!Buffer.isBuffer(body)) return false;
  try {
    return (JSON.parse(body.toString('utf8')) as { event?: unknown }).event === 'PING';
  } catch {
    return false;
  }
};

export const registerPolarWebhookRoutes = ({
  routes,
  database,
  webhookSecret
}: PolarWebhookDeps) => {
  // Its own scope, so the raw-bytes parser applies to this route alone.
  void routes.register(async (scope) => {
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: MAX_NOTICE_BYTES },
      (_request, body, done) => done(null, body)
    );

    scope.post<{ Body: Buffer }>(
      '/v1/webhooks/polar',
      { bodyLimit: MAX_NOTICE_BYTES },
      async (request, reply) => {
        // The header, or the body if it's missing: refusing the PING would
        // fail the webhook's creation, and with it the only showing of the secret.
        const event = request.headers['polar-webhook-event'];
        if (event === 'PING' || isPing(request.body)) return reply.code(200).send();
        if (!database || !webhookSecret) return reply.code(503).send();

        const signature = request.headers['polar-webhook-signature'];
        if (
          !Buffer.isBuffer(request.body) ||
          typeof signature !== 'string' ||
          !polarSignatureMatches(webhookSecret, request.body, signature)
        ) {
          request.log.warn({ provider: 'polar' }, 'wearable.webhook_bad_signature');
          return reply.code(401).send();
        }

        let notice: { event?: unknown; user_id?: unknown; entity_id?: unknown };
        try {
          notice = JSON.parse(request.body.toString('utf8')) as typeof notice;
        } catch {
          return reply.code(400).send();
        }
        if (notice.event !== 'EXERCISE') return reply.code(200).send();
        const polarUser =
          typeof notice.user_id === 'number' || typeof notice.user_id === 'string'
            ? String(notice.user_id)
            : undefined;
        const exerciseId =
          typeof notice.entity_id === 'string' &&
          notice.entity_id.length > 0 &&
          notice.entity_id.length <= 200
            ? notice.entity_id
            : undefined;
        if (!polarUser || !exerciseId) return reply.code(400).send();

        const connection = await database.query<{
          id: string;
          grant_id: string;
          account_id: string;
        }>(
          `SELECT id, grant_id, account_id FROM wearable_connections
           WHERE provider = 'polar' AND provider_user_id = $1`,
          [polarUser]
        );
        const found = connection.rows[0];
        if (!found) return reply.code(200).send();

        await database.query(
          `INSERT INTO outbox_events (topic, aggregate_id, payload) VALUES ($1, $2, $3)
           ON CONFLICT (topic, aggregate_id) WHERE topic = 'wearable.import' DO NOTHING`,
          [
            WEARABLE_IMPORT_TOPIC,
            namedUuid(`polar:${found.id}:${exerciseId}`),
            JSON.stringify({
              provider: 'polar',
              connectionId: found.id,
              grantId: found.grant_id,
              accountId: found.account_id,
              runId: exerciseId
            })
          ]
        );
        return reply.code(200).send();
      }
    );
  });
};
