import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

/**
 * M3.6 against real PostgreSQL: the accepted safety contact can find the
 * shares sent to them, nobody else can, and a stopped share drops out. The
 * list carries who and until when, never a location.
 */
const enabled = postgisIntegrationEnabled();
const recordingId = randomUUID();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'safety-received-integration-secret' });

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

let nextClient = 0;
interface Member {
  token: string;
  id: string;
  email: string;
}

/** A signed-up runner whose email is verified and trusted, as sharing requires. */
const member = async (prefix: string): Promise<Member> => {
  const email = `${prefix}-${randomUUID()}@example.test`;
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `198.51.100.${30 + (nextClient += 1)}`,
    payload: {
      email,
      password: 'a-safe-pilot-password',
      dateOfBirth: '1990-02-02',
      username: `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 8)}`,
      policyVersion: 'm2'
    }
  });
  expect(response.statusCode).toBe(201);
  const token = (response.json() as { accessToken: string }).accessToken;
  const id = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;
  await db.query(
    `UPDATE accounts SET email_verified_at = now(), email_verification_status = 'verified',
       trust_established_at = now() WHERE id = $1`,
    [id]
  );
  return { token, id, email };
};

const as = (who: Member) => ({ authorization: `Bearer ${who.token}` });

const received = async (who: Member) =>
  (
    (
      await app.inject({ method: 'GET', url: '/v1/safety-shares/received', headers: as(who) })
    ).json() as { data: { id: string; sharerUsername: string }[] }
  ).data;

describePostgis('safety shares sent to you (M3.6)', () => {
  it('lists an active share for its accepted contact only, and drops it once stopped', async () => {
    const sharer = await member('sharer');
    const contact = await member('contact');
    const outsider = await member('outsider');

    const invited = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(sharer),
      payload: { email: contact.email }
    });
    expect(invited.statusCode).toBe(201);
    const contactId = (invited.json() as { id: string }).id;

    // Not accepted yet: nothing to see.
    const started = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    if (started.statusCode === 201) expect(await received(contact)).toEqual([]);

    await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(contact)
    });
    const share = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    expect(share.statusCode).toBe(201);
    const shareId = (share.json() as { id: string }).id;

    const list = await received(contact);
    expect(list.map((entry) => entry.id)).toContain(shareId);
    const entry = list.find((candidate) => candidate.id === shareId)!;
    expect(entry.sharerUsername).toMatch(/^sharer_/);
    expect(JSON.stringify(entry)).not.toMatch(/latitude|longitude|tile/i);

    expect(await received(outsider)).toEqual([]);
    expect(await received(sharer)).toEqual([]);

    await app.inject({
      method: 'DELETE',
      url: `/v1/safety-shares/${shareId}`,
      headers: as(sharer)
    });
    expect((await received(contact)).map((candidate) => candidate.id)).not.toContain(shareId);
  });

  it('hides a share once it has expired', async () => {
    const sharer = await member('expsharer');
    const contact = await member('expcontact');
    const invited = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(sharer),
      payload: { email: contact.email }
    });
    const contactId = (invited.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(contact)
    });
    const share = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    const shareId = (share.json() as { id: string }).id;
    await db.query(
      `INSERT INTO safety_share_updates
      (share_session_id, tile_x, tile_y, observed_at, available_at) VALUES ($1, 1, 1, now(), now())`,
      [shareId]
    );
    await db.query(
      `UPDATE safety_share_sessions SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [shareId]
    );
    expect((await received(contact)).map((candidate) => candidate.id)).not.toContain(shareId);
    // Reading its updates is refused too, before the worker marks it expired.
    const updates = await app.inject({
      method: 'GET',
      url: `/v1/safety-shares/${shareId}/updates`,
      headers: as(contact)
    });
    expect(updates.statusCode).toBe(403);
    // The worker's status transition must also erase stored tiles.
    await db.query("UPDATE safety_share_sessions SET status = 'expired' WHERE id = $1", [shareId]);
    expect(
      (await db.query('SELECT id FROM safety_share_updates WHERE share_session_id = $1', [shareId]))
        .rows
    ).toEqual([]);
  });

  it('hides shares and their updates after either runner blocks the other', async () => {
    for (const [blockerRole, blockedRole] of [
      ['sharer', 'contact'],
      ['contact', 'sharer']
    ] as const) {
      const sharer = await member('blksharer');
      const contact = await member('blkcontact');
      const contactId = ((await invite(sharer, contact.email)).json() as { id: string }).id;
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/v1/safety-contacts/${contactId}/accept`,
            headers: as(contact)
          })
        ).statusCode
      ).toBe(200);
      const started = await app.inject({
        method: 'POST',
        url: '/v1/safety-shares',
        headers: as(sharer),
        payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
      });
      expect(started.statusCode).toBe(201);
      const shareId = (started.json() as { id: string }).id;
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/v1/safety-shares/${shareId}/updates`,
            headers: as(sharer),
            payload: {
              recordingId,
              latitude: 1,
              longitude: 10,
              observedAt: new Date().toISOString()
            }
          })
        ).statusCode
      ).toBe(200);
      await db.query(
        `UPDATE safety_share_updates SET available_at = created_at WHERE share_session_id = $1`,
        [shareId]
      );
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/v1/safety-shares/${shareId}/updates`,
            headers: as(contact)
          })
        ).statusCode
      ).toBe(200);

      const blocker = blockerRole === 'sharer' ? sharer : contact;
      const blocked = blockedRole === 'sharer' ? sharer : contact;
      const block = await app.inject({
        method: 'POST',
        url: '/v1/blocks',
        headers: as(blocker),
        payload: { accountId: blocked.id }
      });
      expect(block.statusCode).toBe(200);
      expect(
        (await db.query('SELECT status FROM safety_share_sessions WHERE id=$1', [shareId])).rows[0]
          ?.status
      ).toBe('revoked');
      const restart = await app.inject({
        method: 'POST',
        url: '/v1/safety-shares',
        headers: as(sharer),
        payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
      });
      expect(restart.statusCode).toBe(403);

      expect(await received(contact)).toEqual([]);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/v1/safety-shares/${shareId}/updates`,
            headers: as(contact)
          })
        ).statusCode
      ).toBe(404);
    }
  });

  it('follows the contact who accepted, not whoever holds their old address', async () => {
    const sharer = await member('movesharer');
    const contact = await member('movecontact');
    const invited = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(sharer),
      payload: { email: contact.email }
    });
    const contactId = (invited.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(contact)
    });

    // The contact moves to a new address, and someone else verifies the old one.
    const oldEmail = contact.email;
    await db.query(`UPDATE accounts SET email = $2 WHERE id = $1`, [
      contact.id,
      `moved-${randomUUID()}@example.test`
    ]);
    const newcomer = await member('newcomer');
    await db.query(`UPDATE accounts SET email = $2 WHERE id = $1`, [newcomer.id, oldEmail]);

    const share = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    expect(share.statusCode).toBe(201);
    const shareId = (share.json() as { id: string }).id;

    expect((await received(contact)).map((entry) => entry.id)).toContain(shareId);
    expect(await received(newcomer)).toEqual([]);
    const stolen = await app.inject({
      method: 'GET',
      url: `/v1/safety-shares/${shareId}/updates`,
      headers: as(newcomer)
    });
    expect(stolen.statusCode).toBe(404);
  });

  it('shares nothing from inside the sharer’s privacy zone (B54)', async () => {
    const sharer = await member('zonesharer');
    const contact = await member('zonecontact');
    const invited = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(sharer),
      payload: { email: contact.email }
    });
    const contactId = (invited.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(contact)
    });
    const share = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    const shareId = (share.json() as { id: string }).id;
    // Synthetic coordinates, nowhere in particular.
    await db.query(
      `INSERT INTO privacy_zones (account_id, name, center, radius_meters, geometry)
       VALUES ($1, 'Home', ST_SetSRID(ST_MakePoint(10, 1), 4326), 200,
         ST_Buffer(ST_SetSRID(ST_MakePoint(10, 1), 4326)::geography, 200)::geometry)`,
      [sharer.id]
    );
    const update = (latitude: number, longitude: number, observedAt: string) =>
      app.inject({
        method: 'POST',
        url: `/v1/safety-shares/${shareId}/updates`,
        headers: as(sharer),
        payload: { recordingId, latitude, longitude, observedAt }
      });

    // Inside the zone, and just outside it (within the 200 m reach).
    const hidden = { outcome: 'private-zone' };
    expect((await update(1, 10, new Date(Date.now() - 60_000).toISOString())).json()).toEqual(
      hidden
    );
    expect((await update(1.0035, 10, new Date(Date.now() - 50_000).toISOString())).json()).toEqual(
      hidden
    );
    // Well away from it. Retrying the same fix after losing the response
    // acknowledges the one stored tile without resetting its delay.
    const observedAt = new Date(Date.now() - 40_000).toISOString();
    for (let attempt = 0; attempt < 2; attempt++) {
      const accepted = await update(1.05, 10, observedAt);
      expect(accepted.statusCode).toBe(200);
      expect(accepted.json()).toEqual({ outcome: 'queued' });
    }
    // ~420 m out, past any point-based reach, but in a tile that touches the
    // zone: the contact would still be shown the home tile, so it is dropped.
    expect((await update(1.0038, 10, new Date(Date.now() - 30_000).toISOString())).json()).toEqual(
      hidden
    );

    const stored = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM safety_share_updates WHERE share_session_id = $1',
      [shareId]
    );
    expect(stored.rows[0]!.count).toBe(1);
  });

  it('hides an already-queued tile once its sharer adds a privacy zone', async () => {
    const sharer = await member('latezone');
    const contact = await member('latecontact');
    const contactId = ((await invite(sharer, contact.email)).json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(contact)
    });
    const started = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    const shareId = (started.json() as { id: string }).id;
    for (const [latitude, age] of [
      [1, 60_000],
      [1.05, 40_000]
    ])
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/v1/safety-shares/${shareId}/updates`,
            headers: as(sharer),
            payload: {
              recordingId,
              latitude,
              longitude: 10,
              observedAt: new Date(Date.now() - age).toISOString()
            }
          })
        ).statusCode
      ).toBe(200);

    await app.inject({
      method: 'POST',
      url: '/v1/privacy-zones',
      headers: as(sharer),
      payload: { name: 'Home', center: { latitude: 1, longitude: 10 } }
    });
    await db.query(
      `UPDATE safety_share_updates SET available_at = created_at WHERE share_session_id = $1`,
      [shareId]
    );
    const response = await app.inject({
      method: 'GET',
      url: `/v1/safety-shares/${shareId}/updates`,
      headers: as(contact)
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { updates: { tileY: number }[] }).updates).toEqual([
      expect.objectContaining({ tileY: Math.floor((1.05 * 110574) / 500) })
    ]);
  });
});

const invitationsFor = async (who: Member) =>
  (
    (
      await app.inject({
        method: 'GET',
        url: '/v1/safety-contacts/invitations',
        headers: as(who)
      })
    ).json() as { data: { id: string; inviterUsername: string }[] }
  ).data;

const inbox = async (who: Member, dedupeKey: string) =>
  (
    await db.query<{ body: string; deep_link: string; kind: string }>(
      'SELECT body, deep_link, kind FROM notification_inbox WHERE account_id = $1 AND dedupe_key = $2',
      [who.id, dedupeKey]
    )
  ).rows;

describePostgis('safety contact invitations reach the invited runner', () => {
  it('lists and notifies the invitee only, who alone can accept', async () => {
    const inviter = await member('inviter');
    const invitee = await member('invitee');
    const outsider = await member('bystander');

    const invited = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(inviter),
      payload: { email: invitee.email }
    });
    expect(invited.statusCode).toBe(201);
    const contactId = (invited.json() as { id: string }).id;
    const again = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(inviter),
      payload: { email: invitee.email }
    });
    expect(again.statusCode).toBe(409);

    const waiting = await invitationsFor(invitee);
    expect(waiting.map((entry) => entry.id)).toEqual([contactId]);
    expect(waiting[0]!.inviterUsername).toMatch(/^inviter_/);
    expect(JSON.stringify(waiting)).not.toContain(inviter.email);
    expect(await invitationsFor(inviter)).toEqual([]);
    expect(await invitationsFor(outsider)).toEqual([]);

    const notice = await inbox(invitee, `safety_invite:${contactId}`);
    expect(notice).toHaveLength(1);
    expect(notice[0]!.kind).toBe('account');
    expect(notice[0]!.deep_link).toBe('runsphere://safety');
    expect(notice[0]!.body).not.toContain(inviter.email);

    for (const stranger of [inviter, outsider]) {
      const refused = await app.inject({
        method: 'POST',
        url: `/v1/safety-contacts/${contactId}/accept`,
        headers: as(stranger)
      });
      expect(refused.statusCode).toBe(403);
    }

    const accepted = await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(invitee)
    });
    expect(accepted.statusCode).toBe(200);
    expect(await invitationsFor(invitee)).toEqual([]);
    const sent = await app.inject({
      method: 'GET',
      url: '/v1/safety-contacts',
      headers: as(inviter)
    });
    expect((sent.json() as { data: { id: string; status: string }[] }).data).toContainEqual(
      expect.objectContaining({ id: contactId, status: 'accepted' })
    );
    expect(await inbox(inviter, `safety_accepted:${contactId}`)).toHaveLength(1);
  });

  it('neither lists nor announces an invitation across a block, and says so to nobody', async () => {
    const inviter = await member('blkinviter');
    const invitee = await member('blkinvitee');
    await db.query('INSERT INTO blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)', [
      invitee.id,
      inviter.id
    ]);

    const invited = await app.inject({
      method: 'POST',
      url: '/v1/safety-contacts',
      headers: as(inviter),
      payload: { email: invitee.email }
    });
    // Same answer as without the block, so the block is not disclosed.
    expect(invited.statusCode).toBe(201);
    const contactId = (invited.json() as { id: string }).id;

    expect(await invitationsFor(invitee)).toEqual([]);
    expect(await inbox(invitee, `safety_invite:${contactId}`)).toEqual([]);
  });
});

const invite = (who: Member, email: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/safety-contacts',
    headers: as(who),
    payload: { email }
  });

describePostgis('who can be invited, and declining', () => {
  it('answers the same whether or not an address has a confirmed runner', async () => {
    const inviter = await member('anyinv');
    const unconfirmed = await member('unconf');
    await db.query(
      `UPDATE accounts SET email_verified_at = NULL, trust_established_at = NULL,
         email_verification_status = 'private_pilot' WHERE id = $1`,
      [unconfirmed.id]
    );
    const nobodyEmail = `nobody-${randomUUID()}@example.test`;

    const toNobody = await invite(inviter, nobodyEmail);
    const toUnconfirmed = await invite(inviter, unconfirmed.email);
    expect(toNobody.statusCode).toBe(201);
    expect(toUnconfirmed.statusCode).toBe(201);
    const unconfirmedInviteId = (toUnconfirmed.json() as { id: string }).id;
    // Nobody confirmed to tell yet.
    expect(await inbox(unconfirmed, `safety_invite:${unconfirmedInviteId}`)).toEqual([]);

    // Once they confirm, the invitation is waiting for them, and they can accept.
    await db.query(
      `UPDATE accounts SET email_verified_at = now(), trust_established_at = now(),
         email_verification_status = 'verified' WHERE id = $1`,
      [unconfirmed.id]
    );
    expect((await invitationsFor(unconfirmed)).map((entry) => entry.id)).toEqual([
      unconfirmedInviteId
    ]);
    const accepted = await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${unconfirmedInviteId}/accept`,
      headers: as(unconfirmed)
    });
    expect(accepted.statusCode).toBe(200);
  });

  it('refuses only for reasons about the inviter', async () => {
    const inviter = await member('selfinv');
    expect((await invite(inviter, inviter.email.toUpperCase())).statusCode).toBe(400);

    const unconfirmedInviter = await member('uninv');
    await db.query(
      `UPDATE accounts SET email_verified_at = NULL, email_verification_status = 'private_pilot'
       WHERE id = $1`,
      [unconfirmedInviter.id]
    );
    expect((await invite(unconfirmedInviter, `x-${randomUUID()}@example.test`)).statusCode).toBe(
      403
    );
  });

  it('lets only the invited runner decline, quietly, and not be invited again', async () => {
    const inviter = await member('decinviter');
    const invitee = await member('decinvitee');
    const outsider = await member('decoutsider');
    const contactId = ((await invite(inviter, invitee.email)).json() as { id: string }).id;
    const decline = (who: Member) =>
      app.inject({
        method: 'POST',
        url: `/v1/safety-contacts/${contactId}/decline`,
        headers: as(who)
      });

    expect((await decline(outsider)).statusCode).toBe(404);
    expect((await decline(inviter)).statusCode).toBe(404);
    expect((await decline(invitee)).statusCode).toBe(204);
    expect((await decline(invitee)).statusCode).toBe(404);

    expect(await invitationsFor(invitee)).toEqual([]);
    const sent = await app.inject({
      method: 'GET',
      url: '/v1/safety-contacts',
      headers: as(inviter)
    });
    expect((sent.json() as { data: { id: string }[] }).data.map((row) => row.id)).not.toContain(
      contactId
    );
    expect((await invite(inviter, invitee.email)).statusCode).toBe(409);
    const accept = await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(invitee)
    });
    expect(accept.statusCode).toBe(403);
  });
});

describePostgis('your own active shares', () => {
  it('isolates two runs, stops every contact and never releases a delayed tile after finish', async () => {
    const owner = await member('runsender');
    const first = await member('firstfriend');
    const second = await member('nextfriend');
    const connect = async (who: Member) => {
      const id = (await invite(owner, who.email)).json<{ id: string }>().id;
      await app.inject({
        method: 'POST',
        url: `/v1/safety-contacts/${id}/accept`,
        headers: as(who)
      });
      return id;
    };
    const contact = await connect(first);
    const other = await connect(second);
    const start = (safetyContactId: string, key?: string, durationMinutes = 60) =>
      app.inject({
        method: 'POST',
        url: '/v1/safety-shares',
        headers: as(owner),
        payload: { safetyContactId, durationMinutes, recordingId: key }
      });
    const a = randomUUID();
    const b = randomUUID();
    expect((await start(contact)).statusCode).toBe(400);
    expect((await start(contact, a, 61)).statusCode).toBe(400);
    const session = await start(contact, a);
    expect(session.json()).toMatchObject({ recordingId: a });
    const id = session.json<{ id: string }>().id;
    await start(other, a);
    const next = (await start(contact, b)).json<{ id: string }>().id;
    const update = (shareId: string, key: string, age = 0) =>
      app.inject({
        method: 'POST',
        url: `/v1/safety-shares/${shareId}/updates`,
        headers: as(owner),
        payload: {
          recordingId: key,
          latitude: 1,
          longitude: 10,
          observedAt: new Date(Date.now() - age).toISOString()
        }
      });
    const read = () =>
      app.inject({ method: 'GET', url: `/v1/safety-shares/${id}/updates`, headers: as(first) });
    const stop = (who: Member) =>
      app.inject({
        method: 'DELETE',
        url: `/v1/safety-shares/recordings/${a}`,
        headers: as(who)
      });
    const tiles = async (shareId: string) =>
      (await db.query('SELECT id FROM safety_share_updates WHERE share_session_id = $1', [shareId]))
        .rows;
    expect((await update(id, b)).statusCode).toBe(404);
    expect((await update(id, a, 960000)).statusCode).toBe(200);
    await db.query(
      `UPDATE safety_share_updates SET created_at = now() - interval '16 minutes',
      available_at = now() - interval '1 minute' WHERE share_session_id = $1`,
      [id]
    );
    // No later fix since the phone went offline. Waiting alone releases nothing.
    expect((await read()).json()).toMatchObject({ updates: [] });
    expect((await update(id, a)).statusCode).toBe(200);
    expect((await read()).json<{ updates: unknown[] }>().updates).toHaveLength(1);
    expect((await update(next, b)).statusCode).toBe(200);
    await stop(first);
    expect(await tiles(id)).toHaveLength(2);
    expect((await stop(owner)).statusCode).toBe(204);
    expect((await stop(owner)).statusCode).toBe(204);
    expect((await read()).statusCode).toBe(403);
    expect((await update(id, a)).statusCode).toBe(404);
    expect(await tiles(id)).toHaveLength(0);
    expect(await received(second)).toEqual([]);
    expect((await received(first)).map((item) => item.id)).toEqual([next]);
    expect(await tiles(next)).toHaveLength(1);
    // Upload can beat a queued stop to the server.
    await db.query(
      `INSERT INTO activity_submissions (account_id, idempotency_key, movement_type, request_fingerprint, source)
      VALUES ($1, $2, 'run', 'safety-test', 'phone')`,
      [owner.id, b]
    );
    expect(await received(first)).toEqual([]);
    expect(await tiles(next)).toHaveLength(0);
    expect((await start(contact, b)).statusCode).toBe(403);
  });

  it('lists a running share for its sharer only, until it is stopped', async () => {
    const sharer = await member('actsharer');
    const contact = await member('actcontact');
    const contactId = ((await invite(sharer, contact.email)).json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/safety-contacts/${contactId}/accept`,
      headers: as(contact)
    });
    const share = await app.inject({
      method: 'POST',
      url: '/v1/safety-shares',
      headers: as(sharer),
      payload: { safetyContactId: contactId, recordingId, durationMinutes: 60 }
    });
    const shareId = (share.json() as { id: string }).id;
    const active = async (who: Member) =>
      (
        (
          await app.inject({ method: 'GET', url: '/v1/safety-shares/active', headers: as(who) })
        ).json() as { data: { id: string; safetyContactId: string }[] }
      ).data;

    expect(await active(sharer)).toEqual([
      expect.objectContaining({ id: shareId, safetyContactId: contactId, status: 'active' })
    ]);
    expect(await active(contact)).toEqual([]);

    await app.inject({
      method: 'DELETE',
      url: `/v1/safety-shares/${shareId}`,
      headers: as(sharer)
    });
    expect(await active(sharer)).toEqual([]);
  });
});
