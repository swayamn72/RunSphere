import type { FastifyInstance } from 'fastify';
import {
  ActivityAuthorizationHeadersSchema,
  ErrorResponseSchema,
  PrivacyZoneListResponseSchema,
  PrivacyZoneParamsSchema,
  PrivacyZoneRequestSchema,
  PrivacyZoneResponseSchema,
  SafetyContactAcceptResponseSchema,
  SafetyContactListResponseSchema,
  SafetyContactParamsSchema,
  SafetyContactRequestSchema,
  SafetyContactResponseSchema,
  SafetyInvitationListResponseSchema,
  SafetyRecordingParamsSchema,
  SafetyShareListResponseSchema,
  SafetyShareParamsSchema,
  SafetyShareReceivedListResponseSchema,
  SafetyShareReadResponseSchema,
  SafetyShareRequestSchema,
  SafetyShareResponseSchema,
  SafetyShareUpdateRequestSchema,
  SafetyShareUpdateResponseSchema,
  VisibilityRequestSchema,
  VisibilityResponseSchema,
  type PrivacyZoneRequest,
  type SafetyContactRequest,
  type SafetyShareRequest,
  type SafetyShareUpdateRequest,
  type VisibilityRequest
} from '@runsphere/contracts';
import { withTransaction, type Database } from '@runsphere/db';
import { safetyAccepted, safetyInvite, type NotificationCopy } from '@runsphere/domain';
import { audit, requireAccount } from './auth-routes.js';

const privacyZoneRadiusMeters = 200;
const safetyShareDelayMinutes = 15;
const safetyShareTileSizeMeters = 500;
/** Invitations one runner can hold open or accepted at once; the list returns at most 50. */
const safetyContactLimit = 50;

/**
 * The tile `coarseTile` puts a point in, as a lon/lat box. Columns are scaled
 * by the point's own latitude, as in `coarseTile`, so the box is the one the
 * contact is shown.
 */
export const coarseTileBounds = (latitude: number, longitude: number) => {
  const { x, y } = coarseTile(latitude, longitude);
  const scale = Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  const lngPerTile = safetyShareTileSizeMeters / (111_320 * scale);
  const latPerTile = safetyShareTileSizeMeters / 110_574;
  return {
    west: x * lngPerTile,
    south: y * latPerTile,
    east: (x + 1) * lngPerTile,
    north: (y + 1) * latPerTile
  };
};

export const coarseTile = (latitude: number, longitude: number) => ({
  // Equirectangular tiles deliberately avoid H3 and retain no precise source coordinate.
  x: Math.floor(
    (longitude * 111_320 * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01)) /
      safetyShareTileSizeMeters
  ),
  y: Math.floor((latitude * 110_574) / safetyShareTileSizeMeters)
});

/** SQL: neither account blocks the other. `a` and `b` are SQL expressions, never input. */
const notBlockedSql = (a: string, b: string) => `NOT EXISTS (
  SELECT 1 FROM blocks block WHERE block.revoked_at IS NULL
    AND ((block.blocker_account_id = ${a} AND block.blocked_account_id = ${b})
      OR (block.blocker_account_id = ${b} AND block.blocked_account_id = ${a})))`;

/**
 * Tells `recipientId` about a safety invitation or acceptance, named by
 * `senderId`'s display name (never the email the invitation went to). One
 * notice per invitation and event. Skipped while either blocks the other; the
 * caller's answer does not change, so a block is not disclosed.
 */
const notifySafety = async (
  client: Pick<Database, 'query'>,
  {
    senderId,
    recipientId,
    dedupeKey,
    render
  }: {
    senderId: string;
    recipientId: string;
    dedupeKey: string;
    render: (params: { runnerName: string | undefined }) => NotificationCopy;
  }
) => {
  const sender = await client.query<{ display_name: string | null; blocked: boolean }>(
    `SELECT profile.display_name, NOT ${notBlockedSql('$1', '$2')} AS blocked
     FROM accounts sender LEFT JOIN profiles profile ON profile.account_id = sender.id
     WHERE sender.id = $1`,
    [senderId, recipientId]
  );
  if (!sender.rows[0] || sender.rows[0].blocked) return;
  const notice = render({ runnerName: sender.rows[0].display_name ?? undefined });
  await client.query(
    `INSERT INTO notification_inbox (account_id, kind, title, body, deep_link, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (account_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [recipientId, notice.kind, notice.title, notice.body, notice.deepLink, dedupeKey]
  );
};

export interface SafetyRouteDeps {
  routes: FastifyInstance;
  database: Database | undefined;
  authSecret: string;
}

export const registerSafetyRoutes = ({ routes, database, authSecret }: SafetyRouteDeps) => {
  routes.post<{ Body: PrivacyZoneRequest }>(
    '/v1/privacy-zones',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        body: PrivacyZoneRequestSchema,
        response: {
          201: PrivacyZoneResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const { latitude, longitude } = request.body.center;
      const result = await database.query<{ id: string; geometry_version: number }>(
        `INSERT INTO privacy_zones (account_id, name, center, radius_meters, geometry)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5,
           ST_Buffer(ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $6::double precision)::geometry)
         RETURNING id, geometry_version`,
        [
          accountId,
          request.body.name,
          longitude,
          latitude,
          privacyZoneRadiusMeters,
          privacyZoneRadiusMeters
        ]
      );
      await audit(database, accountId, 'privacy_zone.created', 'privacy_zone', result.rows[0]!.id);
      return reply.code(201).send({
        id: result.rows[0]!.id,
        name: request.body.name,
        center: request.body.center,
        radiusMeters: privacyZoneRadiusMeters,
        geometryVersion: result.rows[0]!.geometry_version
      });
    }
  );

  /**
   * The account's own zones (M3.6), so they can be reviewed and removed. The
   * center is the owner's own data and is already returned on create; it is
   * never logged.
   */
  routes.get(
    '/v1/privacy-zones',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: PrivacyZoneListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const zones = await database.query<{
        id: string;
        name: string;
        latitude: number;
        longitude: number;
        geometry_version: number;
      }>(
        `SELECT id, name, ST_Y(center) AS latitude, ST_X(center) AS longitude, geometry_version
         FROM privacy_zones WHERE account_id = $1 ORDER BY created_at DESC`,
        [accountId]
      );
      return {
        data: zones.rows.map((zone) => ({
          id: zone.id,
          name: zone.name,
          center: { latitude: zone.latitude, longitude: zone.longitude },
          radiusMeters: privacyZoneRadiusMeters,
          geometryVersion: zone.geometry_version
        }))
      };
    }
  );

  /**
   * Remove one zone. Trimming happens when a run is processed, so runs already
   * processed stay trimmed; only runs processed afterwards are affected.
   */
  routes.delete<{ Params: { zoneId: string } }>(
    '/v1/privacy-zones/:zoneId',
    {
      schema: {
        params: PrivacyZoneParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          204: { type: 'null' },
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const removed = await database.query<{ id: string }>(
        'DELETE FROM privacy_zones WHERE id = $1 AND account_id = $2 RETURNING id',
        [request.params.zoneId, accountId]
      );
      if (!removed.rows[0]) return reply.code(404).send({ message: 'Privacy zone not found' });
      await audit(
        database,
        accountId,
        'privacy_zone.deleted',
        'privacy_zone',
        request.params.zoneId
      );
      return reply.code(204).send();
    }
  );

  routes.put<{ Body: VisibilityRequest }>(
    '/v1/account/visibility',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        body: VisibilityRequestSchema,
        response: {
          200: VisibilityResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const visibility = await database.query<{ id: string }>(
        `UPDATE accounts SET profile_visibility = $2, updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL
           AND ($2 = 'private' OR email_verification_status = 'verified')
         RETURNING id`,
        [accountId, request.body.activityVisibility]
      );
      if (!visibility.rows[0])
        return reply
          .code(403)
          .send({ message: 'A verified account is required for follower visibility' });
      await audit(database, accountId, 'visibility.updated', 'account', accountId, {
        activityVisibility: request.body.activityVisibility
      });
      return { activityVisibility: request.body.activityVisibility };
    }
  );

  routes.get(
    '/v1/safety-contacts',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SafetyContactListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const contacts = await database.query<{
        id: string;
        email: string;
        status: 'pending' | 'accepted';
      }>(
        `SELECT id, email, status FROM safety_contacts
         WHERE account_id = $1 AND status <> 'revoked' ORDER BY created_at DESC LIMIT 50`,
        [accountId]
      );
      return { data: contacts.rows };
    }
  );

  /**
   * Invitations addressed to you, waiting for your answer. The list above is
   * the ones you sent, so before this the invited runner had nowhere to find
   * one (review finding, 2026-12-06). Matched the way accept matches: the
   * invitation's address is yours, and both accounts are verified, trusted
   * and not deleted, so everything listed here can be accepted. Hidden while
   * either of you blocks the other.
   */
  routes.get(
    '/v1/safety-contacts/invitations',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SafetyInvitationListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const invitations = await database.query<{
        id: string;
        display_name: string | null;
        username: string;
        created_at: Date;
      }>(
        `SELECT invitation.id, profile.display_name, inviter.username, invitation.created_at
         FROM safety_contacts invitation
         JOIN accounts invitee ON invitee.id = $1
         JOIN accounts inviter ON inviter.id = invitation.account_id
         LEFT JOIN profiles profile ON profile.account_id = inviter.id
         WHERE invitation.status = 'pending' AND lower(invitation.email) = lower(invitee.email)
           AND invitee.email_verified_at IS NOT NULL AND invitee.trust_established_at IS NOT NULL
           AND invitee.deleted_at IS NULL
           AND inviter.email_verified_at IS NOT NULL AND inviter.trust_established_at IS NOT NULL
           AND inviter.deleted_at IS NULL
           AND ${notBlockedSql('$1', 'inviter.id')}
         ORDER BY invitation.created_at DESC
         LIMIT 50`,
        [accountId]
      );
      return {
        data: invitations.rows.map((row) => ({
          id: row.id,
          inviterDisplayName: row.display_name ?? row.username,
          inviterUsername: row.username,
          invitedAt: row.created_at.toISOString()
        }))
      };
    }
  );

  routes.post<{ Body: SafetyContactRequest }>(
    '/v1/safety-contacts',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        body: SafetyContactRequestSchema,
        response: {
          201: SafetyContactResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          409: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const email = request.body.email.trim().toLowerCase();
      const owner = await database.query<{ own_email: boolean; contacts: number }>(
        `SELECT lower(owner.email) = $2 AS own_email,
           (SELECT count(*)::int FROM safety_contacts
            WHERE account_id = owner.id AND status <> 'revoked') AS contacts
         FROM accounts owner
         WHERE owner.id = $1 AND owner.email_verified_at IS NOT NULL
           AND owner.trust_established_at IS NOT NULL AND owner.deleted_at IS NULL`,
        [accountId, email]
      );
      if (!owner.rows[0])
        return reply
          .code(403)
          .send({ message: 'Confirm your email before inviting a safety contact' });
      if (owner.rows[0].own_email)
        return reply.code(400).send({ message: 'A safety contact must be someone else' });
      if (owner.rows[0].contacts >= safetyContactLimit)
        return reply.code(409).send({ message: 'Safety contact limit reached' });
      // Whether the address belongs to a confirmed runner changes who is told,
      // never the answer: refusing an address with no account told any
      // confirmed runner which addresses had one (review, 2026-12-07). An
      // invitation to an address that joins and confirms later shows up in
      // its runner's list then, because the list and accept match on email.
      const invitee = await database.query<{ id: string }>(
        `SELECT id FROM accounts
         WHERE lower(email) = $1 AND id <> $2 AND email_verified_at IS NOT NULL
           AND trust_established_at IS NOT NULL AND deleted_at IS NULL`,
        [email, accountId]
      );
      const inviteeId = invitee.rows[0]?.id;
      try {
        const contact = await withTransaction(database, async (client) => {
          const inserted = await client.query<{ id: string; email: string; status: 'pending' }>(
            `INSERT INTO safety_contacts (account_id, email) VALUES ($1, $2)
             RETURNING id, email, status`,
            [accountId, email]
          );
          const row = inserted.rows[0]!;
          await audit(client, accountId, 'safety_contact.invited', 'safety_contact', row.id);
          // Without this the invited runner had no way to learn there was
          // anything to accept (review finding, 2026-12-06).
          if (inviteeId)
            await notifySafety(client, {
              senderId: accountId,
              recipientId: inviteeId,
              dedupeKey: `safety_invite:${row.id}`,
              render: safetyInvite
            });
          return row;
        });
        return reply.code(201).send(contact);
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          return reply.code(409).send({ message: 'Safety contact already exists' });
        throw error;
      }
    }
  );

  routes.post<{ Params: { safetyContactId: string } }>(
    '/v1/safety-contacts/:safetyContactId/accept',
    {
      schema: {
        params: SafetyContactParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SafetyContactAcceptResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const accepted = await withTransaction(database, async (client) => {
        const updated = await client.query<{ id: string; owner_id: string }>(
          // The acceptor's account is recorded, and every read of a share
          // joins on it (migration 067): matching the address on each read let
          // whoever held it next inherit the contact.
          `UPDATE safety_contacts safety_contact SET status = 'accepted', accepted_at = now(), updated_at = now(),
             contact_account_id = contact.id
           FROM accounts contact, accounts owner
           WHERE safety_contact.id = $1 AND lower(safety_contact.email) = lower(contact.email)
             AND contact.id = $2 AND owner.id = safety_contact.account_id
             AND safety_contact.status = 'pending' AND contact.email_verified_at IS NOT NULL
             AND contact.trust_established_at IS NOT NULL AND contact.deleted_at IS NULL
             AND owner.email_verified_at IS NOT NULL AND owner.trust_established_at IS NOT NULL
             AND owner.deleted_at IS NULL AND ${notBlockedSql('owner.id', 'contact.id')}
           RETURNING safety_contact.id, safety_contact.account_id AS owner_id`,
          [request.params.safetyContactId, accountId]
        );
        const row = updated.rows[0];
        if (!row) return undefined;
        await audit(client, accountId, 'safety_contact.accepted', 'safety_contact', row.id);
        await notifySafety(client, {
          senderId: accountId,
          recipientId: row.owner_id,
          dedupeKey: `safety_accepted:${row.id}`,
          render: safetyAccepted
        });
        return row;
      });
      if (accepted) return { status: 'accepted' as const };
      const existing = await database.query<{ id: string }>(
        'SELECT id FROM safety_contacts WHERE id = $1',
        [request.params.safetyContactId]
      );
      return existing.rows[0]
        ? reply.code(403).send({ message: 'Safety contact cannot be accepted' })
        : reply.code(404).send({ message: 'Safety contact not found' });
    }
  );

  /**
   * The invited runner says no. Only the address the invitation went to can
   * decline it, and only while it is pending. The sender is not told; their
   * list stops showing it, and the same address can't be invited again.
   * Anything else answers 404, so this discloses no invitation.
   */
  routes.post<{ Params: { safetyContactId: string } }>(
    '/v1/safety-contacts/:safetyContactId/decline',
    {
      schema: {
        params: SafetyContactParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          204: { type: 'null' },
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const declined = await withTransaction(database, async (client) => {
        const updated = await client.query<{ id: string }>(
          `UPDATE safety_contacts invitation
           SET status = 'revoked', revoked_at = now(), updated_at = now()
           FROM accounts invitee
           WHERE invitation.id = $1 AND invitee.id = $2 AND invitee.deleted_at IS NULL
             AND lower(invitation.email) = lower(invitee.email)
             AND invitation.status = 'pending'
           RETURNING invitation.id`,
          [request.params.safetyContactId, accountId]
        );
        const row = updated.rows[0];
        if (row)
          await audit(client, accountId, 'safety_contact.declined', 'safety_contact', row.id);
        return row;
      });
      return declined
        ? reply.code(204).send()
        : reply.code(404).send({ message: 'Safety invitation not found' });
    }
  );

  routes.post<{ Body: SafetyShareRequest }>(
    '/v1/safety-shares',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        body: SafetyShareRequestSchema,
        response: {
          201: SafetyShareResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const share = await withTransaction(database, async (client) => {
        // Block and share creation serialize on the same ordered account pair.
        // Read block state in a fresh statement after waiting for those locks.
        await client.query(
          `SELECT id FROM accounts WHERE id IN (
             SELECT account_id FROM safety_contacts WHERE id=$1 AND account_id=$2
             UNION SELECT contact_account_id FROM safety_contacts WHERE id=$1 AND account_id=$2
           ) ORDER BY id FOR KEY SHARE`,
          [request.body.safetyContactId, accountId]
        );
        const contact = await client.query<{ id: string }>(
          `SELECT safety_contact.id
         FROM safety_contacts safety_contact
         JOIN accounts owner ON owner.id = safety_contact.account_id
         JOIN accounts contact ON contact.id = safety_contact.contact_account_id
         WHERE safety_contact.id = $1 AND safety_contact.account_id = $2 AND safety_contact.status = 'accepted'
           AND owner.email_verified_at IS NOT NULL AND owner.trust_established_at IS NOT NULL
           AND contact.email_verified_at IS NOT NULL AND contact.trust_established_at IS NOT NULL
           AND owner.deleted_at IS NULL AND contact.deleted_at IS NULL AND ${notBlockedSql('owner.id', 'contact.id')}`,
          [request.body.safetyContactId, accountId]
        );
        if (!contact.rows[0]) return undefined;
        // The phone reserves the recording ID before the run. Once that key
        // has been uploaded the recording is over, even if its stop was lost.
        const finished = await client.query(
          'SELECT 1 FROM activity_submissions WHERE account_id = $1 AND idempotency_key = $2::uuid::text',
          [accountId, request.body.recordingId]
        );
        if (finished.rows.length) return undefined;
        const share = await client.query<{
          id: string;
          safety_contact_id: string;
          status: 'active';
          expires_at: Date;
        }>(
          `INSERT INTO safety_share_sessions
           (account_id, safety_contact_id, recording_id, delay_minutes, tile_size_meters, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + ($6::text || ' minutes')::interval)
         RETURNING id, safety_contact_id, status, expires_at`,
          [
            accountId,
            request.body.safetyContactId,
            request.body.recordingId,
            safetyShareDelayMinutes,
            safetyShareTileSizeMeters,
            request.body.durationMinutes
          ]
        );
        await audit(client, accountId, 'safety_share.started', 'safety_share', share.rows[0]!.id);
        return share;
      });
      if (!share)
        return reply
          .code(403)
          .send({ message: 'An accepted, verified safety contact is required' });
      return reply.code(201).send({
        id: share.rows[0]!.id,
        recordingId: request.body.recordingId,
        safetyContactId: share.rows[0]!.safety_contact_id,
        status: share.rows[0]!.status,
        delayMinutes: safetyShareDelayMinutes,
        tileSizeMeters: safetyShareTileSizeMeters,
        expiresAt: new Date(share.rows[0]!.expires_at).toISOString()
      });
    }
  );

  routes.post<{ Params: { shareId: string }; Body: SafetyShareUpdateRequest }>(
    '/v1/safety-shares/:shareId/updates',
    {
      schema: {
        params: SafetyShareParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        body: SafetyShareUpdateRequestSchema,
        response: {
          200: SafetyShareUpdateResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      // ADR-0002: privacy zones apply before any location is shared, and a
      // contact watching tiles appear would otherwise see the tile of home
      // every time the run starts or ends there (B54). What the contact sees
      // is the 500 m tile, so the tile is what is checked: an update is
      // dropped when its tile touches a zone's 200 m circle, wherever in the
      // tile the point was. Measuring from the point instead let the home
      // tile through from its far side (review, 2026-12-07). Dropped, not
      // refused: the share carries on, and the contact sees a gap.
      const bounds = coarseTileBounds(request.body.latitude, request.body.longitude);
      const shareActive = await database.query<{ inside_zone: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM privacy_zones zone
           WHERE zone.account_id = $2
             AND ST_DWithin(ST_MakeEnvelope($3, $4, $5, $6, 4326)::geography,
               zone.center::geography, zone.radius_meters)) AS inside_zone
         FROM safety_share_sessions
         WHERE id = $1 AND account_id = $2 AND recording_id = $7
           AND status = 'active' AND expires_at > now()`,
        [
          request.params.shareId,
          accountId,
          bounds.west,
          bounds.south,
          bounds.east,
          bounds.north,
          request.body.recordingId
        ]
      );
      if (!shareActive.rows[0])
        return reply.code(404).send({ message: 'Active safety share not found' });
      if (shareActive.rows[0].inside_zone) return reply.code(200).send({ outcome: 'private-zone' });
      const tile = coarseTile(request.body.latitude, request.body.longitude);
      // Serialize with stop/expiry. A concurrent insert must either precede
      // the deletion of the tiles or see the closed session and write none.
      // A retry after a lost acknowledgement can find the timestamp already
      // queued. Acknowledge the locked session without changing the delay.
      const saved = await database.query<{ id: string }>(
        `WITH sending AS (
           SELECT id FROM safety_share_sessions
           WHERE id = $1 AND account_id = $2 AND recording_id = $6
             AND status = 'active' AND expires_at > now() FOR UPDATE
         ), queued AS (
           INSERT INTO safety_share_updates (share_session_id, tile_x, tile_y, observed_at, available_at)
           SELECT id, $3, $4, least($5::timestamptz, now()), now() + interval '15 minutes'
           FROM sending
           ON CONFLICT (share_session_id, observed_at) DO NOTHING
         )
         SELECT id FROM sending`,
        [
          request.params.shareId,
          accountId,
          tile.x,
          tile.y,
          request.body.observedAt,
          request.body.recordingId
        ]
      );
      return saved.rows[0]
        ? reply.code(200).send({ outcome: 'queued' })
        : reply.code(404).send({ message: 'Active safety share not found' });
    }
  );

  /**
   * Your own shares still running. Before this the app held a share's id only
   * on the Safety screen, so leaving it lost the stop control while the share
   * ran on, and nothing during a run knew there was a share to send to
   * (review, 2026-12-07).
   */
  routes.get(
    '/v1/safety-shares/active',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SafetyShareListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const shares = await database.query<{
        id: string;
        recording_id: string;
        safety_contact_id: string;
        expires_at: Date;
      }>(
        `SELECT id, recording_id, safety_contact_id, expires_at FROM safety_share_sessions
         WHERE account_id = $1 AND status = 'active' AND expires_at > now() AND recording_id IS NOT NULL
         ORDER BY created_at DESC
         LIMIT 50`,
        [accountId]
      );
      return {
        data: shares.rows.map((row) => ({
          id: row.id,
          recordingId: row.recording_id,
          safetyContactId: row.safety_contact_id,
          status: 'active' as const,
          delayMinutes: safetyShareDelayMinutes,
          tileSizeMeters: safetyShareTileSizeMeters,
          expiresAt: row.expires_at.toISOString()
        }))
      };
    }
  );

  /**
   * Active shares where the reader is the accepted contact (M3.6). The gate
   * is the same as reading one share's updates: the contact email is the
   * reader's, the invitation was accepted, and the reader is verified and
   * trusted. A revoked, expired or deleted sharer drops out.
   */
  routes.get(
    '/v1/safety-shares/received',
    {
      schema: {
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SafetyShareReceivedListResponseSchema,
          401: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const shares = await database.query<{
        id: string;
        display_name: string | null;
        username: string;
        created_at: Date;
        expires_at: Date;
      }>(
        `SELECT session.id, profile.display_name, sharer.username, session.created_at,
           session.expires_at
         FROM safety_share_sessions session
         JOIN safety_contacts contact ON contact.id = session.safety_contact_id
         JOIN accounts recipient ON recipient.id = contact.contact_account_id
         JOIN accounts sharer ON sharer.id = session.account_id
         LEFT JOIN profiles profile ON profile.account_id = sharer.id
         WHERE recipient.id = $1 AND contact.status = 'accepted'
           AND recipient.email_verified_at IS NOT NULL AND recipient.trust_established_at IS NOT NULL
           AND recipient.deleted_at IS NULL AND sharer.deleted_at IS NULL
           AND ${notBlockedSql('recipient.id', 'sharer.id')}
           AND session.status = 'active' AND session.expires_at > now() AND session.recording_id IS NOT NULL
         ORDER BY session.created_at DESC
         LIMIT 50`,
        [accountId]
      );
      return {
        data: shares.rows.map((row) => ({
          id: row.id,
          sharerDisplayName: row.display_name ?? row.username,
          sharerUsername: row.username,
          startedAt: row.created_at.toISOString(),
          expiresAt: row.expires_at.toISOString()
        }))
      };
    }
  );

  routes.get<{ Params: { shareId: string } }>(
    '/v1/safety-shares/:shareId/updates',
    {
      schema: {
        params: SafetyShareParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          200: SafetyShareReadResponseSchema,
          401: ErrorResponseSchema,
          403: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const share = await database.query<{
        status: 'active' | 'revoked' | 'expired';
        delay_minutes: number;
        tile_size_meters: number;
      }>(
        `SELECT CASE WHEN session.status = 'active' AND session.expires_at <= now()
                  THEN 'expired' ELSE session.status END AS status,
           session.delay_minutes, session.tile_size_meters
         FROM safety_share_sessions session
         JOIN safety_contacts contact ON contact.id = session.safety_contact_id
         JOIN accounts recipient ON recipient.id = contact.contact_account_id
         JOIN accounts sharer ON sharer.id = session.account_id
         WHERE session.id = $1 AND recipient.id = $2 AND contact.status = 'accepted' AND session.recording_id IS NOT NULL
           AND recipient.email_verified_at IS NOT NULL AND recipient.trust_established_at IS NOT NULL
           AND recipient.deleted_at IS NULL AND sharer.deleted_at IS NULL
           AND ${notBlockedSql('recipient.id', 'sharer.id')}`,
        [request.params.shareId, accountId]
      );
      const session = share.rows[0];
      if (!session) return reply.code(404).send({ message: 'Safety share not found' });
      if (session.status !== 'active')
        return reply.code(403).send({ message: 'Safety share is not active' });
      const updates = await database.query<{
        tile_x: number;
        tile_y: number;
        observed_at: Date;
      }>(
        `WITH tiles AS (
           SELECT update_row.*, session.account_id,
             greatest(-90.0, update_row.tile_y * 500.0 / 110574.0) AS south,
             least(90.0, (update_row.tile_y + 1.0) * 500.0 / 110574.0) AS north
           FROM safety_share_updates update_row
           JOIN safety_share_sessions session ON session.id = update_row.share_session_id
           WHERE update_row.share_session_id = $1 AND update_row.available_at <= now()
             AND session.status = 'active' AND session.expires_at > now()
             -- Time passing alone cannot release a tile after an offline finish.
             -- Require a further update from this same run after the delay.
             AND update_row.available_at <= (
               SELECT max(later.created_at) FROM safety_share_updates later
               WHERE later.share_session_id = $1
             )
         ), bounds AS (
           SELECT tiles.*,
             greatest(0.01, least(cos(radians(south)), cos(radians(north)))) AS min_cos,
             greatest(0.01, cos(radians(greatest(south, least(north, 0.0))))) AS max_cos
           FROM tiles
         ), extents AS (
           SELECT bounds.*,
             greatest(-180.0, least(180.0, least(
               tile_x * 500.0 / (111320.0 * min_cos),
               tile_x * 500.0 / (111320.0 * max_cos),
               (tile_x + 1.0) * 500.0 / (111320.0 * min_cos),
               (tile_x + 1.0) * 500.0 / (111320.0 * max_cos)))) AS west,
             greatest(-180.0, least(180.0, greatest(
               tile_x * 500.0 / (111320.0 * min_cos),
               tile_x * 500.0 / (111320.0 * max_cos),
               (tile_x + 1.0) * 500.0 / (111320.0 * min_cos),
               (tile_x + 1.0) * 500.0 / (111320.0 * max_cos)))) AS east
           FROM bounds
         )
         SELECT tile_x, tile_y, observed_at FROM extents tile
         WHERE NOT EXISTS (
           SELECT 1 FROM privacy_zones zone
           WHERE zone.account_id = tile.account_id
             AND ST_DWithin(
               ST_MakeEnvelope(west, south, east, north, 4326)::geography,
               zone.center::geography, zone.radius_meters)
         )
         ORDER BY observed_at DESC LIMIT 100`,
        [request.params.shareId]
      );
      return {
        status: session.status,
        delayMinutes: safetyShareDelayMinutes,
        tileSizeMeters: safetyShareTileSizeMeters,
        updates: updates.rows.map((update) => ({
          tileX: update.tile_x,
          tileY: update.tile_y,
          observedAt: new Date(update.observed_at).toISOString()
        }))
      };
    }
  );

  // One idempotent stop covers all contacts, even if the phone never received
  // the list of shares or lost the response to its previous stop.
  routes.delete<{ Params: { recordingId: string } }>(
    '/v1/safety-shares/recordings/:recordingId',
    {
      schema: {
        params: SafetyRecordingParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: { 204: { type: 'null' }, 401: ErrorResponseSchema, 503: ErrorResponseSchema }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      await withTransaction(database, async (client) => {
        const revoked = await client.query<{ id: string }>(
          `UPDATE safety_share_sessions SET status = 'revoked', revoked_at = now()
           WHERE account_id = $1 AND recording_id = $2 AND status = 'active' RETURNING id`,
          [accountId, request.params.recordingId]
        );
        for (const row of revoked.rows)
          await audit(client, accountId, 'safety_share.revoked', 'safety_share', row.id);
      });
      return reply.code(204).send();
    }
  );

  routes.delete<{ Params: { shareId: string } }>(
    '/v1/safety-shares/:shareId',
    {
      schema: {
        params: SafetyShareParamsSchema,
        headers: ActivityAuthorizationHeadersSchema,
        response: {
          204: { type: 'null' },
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          503: ErrorResponseSchema
        }
      }
    },
    async (request, reply) => {
      if (!database) return reply.code(503).send({ message: 'Service unavailable' });
      const accountId = requireAccount(request, reply, authSecret);
      if (!accountId) return;
      const revoked = await database.query<{ id: string }>(
        `UPDATE safety_share_sessions SET status = 'revoked', revoked_at = now()
         WHERE id = $1 AND account_id = $2 AND status = 'active' RETURNING id`,
        [request.params.shareId, accountId]
      );
      if (!revoked.rows[0])
        return reply.code(404).send({ message: 'Active safety share not found' });
      await audit(
        database,
        accountId,
        'safety_share.revoked',
        'safety_share',
        request.params.shareId
      );
      return reply.code(204).send();
    }
  );
};
