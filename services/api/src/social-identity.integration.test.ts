import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

/**
 * ADR-0014 against real PostgreSQL: sign-up with a date of birth and a
 * username, the privacy settings, and the rule that search, profiles and
 * friend requests never show a runner more than their settings allow.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const app = buildApp({ db, authSecret: 'social-identity-integration-secret' });
const PASSWORD = 'a-safe-pilot-password';

beforeAll(async () => {
  if (enabled) await migrate(db);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

let nextClient = 0;
const suffix = () => randomUUID().replace(/-/g, '').slice(0, 8);

const signUp = (payload: Record<string, unknown>) =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    remoteAddress: `203.0.113.${(nextClient += 1) % 250}`,
    payload: {
      email: `id-${randomUUID()}@example.test`,
      password: PASSWORD,
      policyVersion: 'm2',
      ...payload
    }
  });

interface Runner {
  token: string;
  id: string;
  username: string;
}

const runner = async (prefix = 'run'): Promise<Runner> => {
  const username = `${prefix}_${suffix()}`;
  const response = await signUp({ dateOfBirth: '1995-06-15', username });
  expect(response.statusCode).toBe(201);
  const token = (response.json() as { accessToken: string }).accessToken;
  const id = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()).sub as string;
  return { token, id, username };
};

const as = (who: Runner) => ({ authorization: `Bearer ${who.token}` });

const settle = (who: Runner, settings: Record<string, unknown>) =>
  app.inject({ method: 'PUT', url: '/v1/privacy-settings', headers: as(who), payload: settings });

const befriend = async (a: Runner, b: Runner) => {
  await app.inject({
    method: 'POST',
    url: '/v1/friends/requests',
    headers: as(a),
    payload: { username: b.username }
  });
  const pending = await app.inject({ method: 'GET', url: '/v1/friends/requests', headers: as(b) });
  const request = (pending.json() as { data: { id: string; accountId: string }[] }).data.find(
    (entry) => entry.accountId === a.id
  );
  expect(request).toBeDefined();
  await app.inject({
    method: 'POST',
    url: `/v1/friends/requests/${request!.id}/respond`,
    headers: as(b),
    payload: { accept: true }
  });
};

const search = async (reader: Runner, q: string) =>
  (
    (
      await app.inject({
        method: 'GET',
        url: `/v1/profiles/search?q=${encodeURIComponent(q)}`,
        headers: as(reader)
      })
    ).json() as { data: { username: string }[] }
  ).data.map((profile) => profile.username);

const profileStatus = async (reader: Runner, username: string) =>
  (
    await app.inject({
      method: 'GET',
      url: `/v1/profiles/by-username/${username}`,
      headers: as(reader)
    })
  ).statusCode;

describePostgis('sign-up with date of birth and username (ADR-0014)', () => {
  it('refuses under-18s and accepts adults with their chosen username', async () => {
    const minor = await signUp({ dateOfBirth: '2015-01-01', username: `kid_${suffix()}` });
    expect(minor.statusCode).toBe(400);
    expect((minor.json() as { message: string }).message).toMatch(/18 or older/);

    const adult = await runner('adult');
    const identity = await app.inject({
      method: 'GET',
      url: '/v1/account/identity',
      headers: as(adult)
    });
    expect(identity.json()).toEqual({
      username: adult.username,
      hasDateOfBirth: true,
      hasPassword: true,
      googleLinked: false,
      appleLinked: false
    });
  });

  it('checks the date of birth and then keeps only the fact it was given (migration 052)', async () => {
    const adult = await runner('dob');
    const stored = await db.query<{ birth_date: string | null; by_dob: boolean }>(
      'SELECT birth_date, age_checked_by_birth_date AS by_dob FROM accounts WHERE id = $1',
      [adult.id]
    );
    expect(stored.rows[0]).toEqual({ birth_date: null, by_dob: true });
  });

  it('says a taken username is taken, and refuses bad names and unknown areas', async () => {
    const first = await runner('taken');
    const again = await signUp({
      dateOfBirth: '1990-01-01',
      username: first.username.toUpperCase()
    });
    expect(again.statusCode).toBe(409);
    expect((await signUp({ dateOfBirth: '1990-01-01', username: 'admin' })).statusCode).toBe(400);
    expect(
      (
        await signUp({
          dateOfBirth: '1990-01-01',
          username: `area_${suffix()}`,
          homeArea: '14 Hill Road'
        })
      ).statusCode
    ).toBe(400);

    const check = await app.inject({
      method: 'GET',
      url: `/v1/usernames/${first.username}/availability`
    });
    expect(check.json()).toMatchObject({ available: false });
  });

  it('refuses the old age checkbox, and generates a username when none is picked', async () => {
    expect((await signUp({ ageAssertion: true })).statusCode).toBe(400);
    const unnamed = await signUp({ dateOfBirth: '1990-01-01' });
    expect(unnamed.statusCode).toBe(201);
    const token = (unnamed.json() as { accessToken: string }).accessToken;
    const identity = await app.inject({
      method: 'GET',
      url: '/v1/account/identity',
      headers: { authorization: `Bearer ${token}` }
    });
    expect((identity.json() as { username: string }).username).toMatch(/^runner_[0-9a-f]{12}$/);
    expect((await signUp({})).statusCode).toBe(400);
  });

  it('gives a new sign-up the public defaults, and saving marks them reviewed', async () => {
    const fresh = await runner('fresh');
    const settings = await app.inject({
      method: 'GET',
      url: '/v1/privacy-settings',
      headers: as(fresh)
    });
    expect(settings.json()).toMatchObject({
      profileVisibility: 'everyone',
      searchable: true,
      runsVisibility: 'friends',
      showStartTimes: false,
      // Off by default since migration 056 (ADR-0015).
      trimStartFinish: false,
      reviewed: false
    });
    const saved = await settle(fresh, { ghostRaces: false });
    expect(saved.json()).toMatchObject({ ghostRaces: false, reviewed: true });
  });

  it('stores the start/finish switch, which used to stay on the phone (M9 9.0)', async () => {
    const who = await runner('trim');
    const on = await settle(who, { trimStartFinish: true });
    expect(on.json()).toMatchObject({ trimStartFinish: true });
    const reread = await app.inject({
      method: 'GET',
      url: '/v1/privacy-settings',
      headers: as(who)
    });
    expect(reread.json()).toMatchObject({ trimStartFinish: true });
  });

  it('leaves settings unreviewed after a start/finish-only save, until audiences are set', async () => {
    const fresh = await runner('review');
    const reviewed = async () =>
      (
        (
          await app.inject({ method: 'GET', url: '/v1/privacy-settings', headers: as(fresh) })
        ).json() as { reviewed: boolean }
      ).reviewed;

    const trimmed = await settle(fresh, { trimStartFinish: true });
    expect(trimmed.json()).toMatchObject({ trimStartFinish: true, reviewed: false });
    expect(await reviewed()).toBe(false);

    const saved = await settle(fresh, { profileVisibility: 'friends', runsVisibility: 'only_me' });
    expect(saved.json()).toMatchObject({ trimStartFinish: true, reviewed: true });

    // A later start/finish change doesn't undo the review.
    const again = await settle(fresh, { trimStartFinish: false });
    expect(again.json()).toMatchObject({ trimStartFinish: false, reviewed: true });
    expect(await reviewed()).toBe(true);
  });
});

describePostgis('search and profiles respect every runner’s settings (ADR-0014)', () => {
  it('shows public runners, hides friends-only ones from strangers, and never shows only-me', async () => {
    const tag = suffix();
    const reader = await runner(`r${tag}`);
    const open = await runner(`o${tag}`);
    const friendsOnly = await runner(`f${tag}`);
    const hidden = await runner(`h${tag}`);
    const unsearchable = await runner(`u${tag}`);
    await settle(friendsOnly, { profileVisibility: 'friends' });
    await settle(hidden, { profileVisibility: 'only_me' });
    await settle(unsearchable, { searchable: false });

    for (const who of [open, friendsOnly, hidden, unsearchable]) await search(reader, who.username);
    expect(await search(reader, open.username)).toEqual([open.username]);
    expect(await search(reader, friendsOnly.username)).toEqual([]);
    expect(await search(reader, hidden.username)).toEqual([]);
    expect(await search(reader, unsearchable.username)).toEqual([]);

    expect(await profileStatus(reader, open.username)).toBe(200);
    expect(await profileStatus(reader, friendsOnly.username)).toBe(404);
    expect(await profileStatus(reader, hidden.username)).toBe(404);
    // Not searchable is still reachable by its exact link or QR code.
    expect(await profileStatus(reader, unsearchable.username)).toBe(200);

    // Once friends, the friends-only runner appears.
    await befriend(friendsOnly, reader);
    expect(await search(reader, friendsOnly.username)).toEqual([friendsOnly.username]);
    expect(await profileStatus(reader, friendsOnly.username)).toBe(200);
    // Only me stays hidden even from a friend.
    await befriend(hidden, reader);
    expect(await profileStatus(reader, hidden.username)).toBe(404);
  });

  it('hides a runner from someone they blocked, both ways', async () => {
    const tag = suffix();
    const blocker = await runner(`b${tag}`);
    const blocked = await runner(`x${tag}`);
    await app.inject({
      method: 'POST',
      url: '/v1/blocks',
      headers: as(blocker),
      payload: { accountId: blocked.id }
    });
    expect(await search(blocked, blocker.username)).toEqual([]);
    expect(await profileStatus(blocked, blocker.username)).toBe(404);
    expect(await profileStatus(blocker, blocked.username)).toBe(404);
  });

  it('hides a public profile and run log as soon as erasure is requested', async () => {
    const owner = await runner('erase');
    const reader = await runner();
    await settle(owner, {
      profileVisibility: 'everyone',
      searchable: true,
      runsVisibility: 'everyone'
    });
    const runLog = () =>
      app.inject({
        method: 'GET',
        url: `/v1/profiles/by-username/${owner.username}/runs`,
        headers: as(reader)
      });

    expect(await search(reader, owner.username)).toEqual([owner.username]);
    expect(await profileStatus(reader, owner.username)).toBe(200);
    expect((await runLog()).statusCode).toBe(200);

    const deletion = await app.inject({
      method: 'DELETE',
      url: '/v1/account',
      headers: as(owner),
      payload: { password: PASSWORD }
    });
    expect(deletion.statusCode).toBe(202);
    expect(await search(reader, owner.username)).toEqual([]);
    expect(await profileStatus(reader, owner.username)).toBe(404);
    expect((await runLog()).statusCode).toBe(404);
  });

  it('refuses an offensive display name and keeps the old one (App Review 1.2)', async () => {
    const who = await runner('named');
    const rename = (displayName: string) =>
      app.inject({
        method: 'PUT',
        url: '/v1/profile',
        headers: as(who),
        payload: { displayName }
      });
    expect((await rename('Maya Hart')).statusCode).toBe(200);

    const refused = await rename('f u c k');

    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toEqual({ message: "That name isn't allowed. Try another." });
    const kept = await app.inject({ method: 'GET', url: '/v1/profile', headers: as(who) });
    expect((kept.json() as { displayName: string }).displayName).toBe('Maya Hart');
  });

  it('treats % and _ in a search as letters, not wildcards', async () => {
    const reader = await runner('wild');
    expect(await search(reader, '%%')).toEqual([]);
  });
});

describePostgis('friend requests by username follow "who can send me requests"', () => {
  it('delivers when open, and silently drops when set to nobody', async () => {
    const tag = suffix();
    const sender = await runner(`s${tag}`);
    const open = await runner(`a${tag}`);
    const closed = await runner(`n${tag}`);
    await settle(closed, { friendRequestsFrom: 'nobody' });

    const profile = await app.inject({
      method: 'GET',
      url: `/v1/profiles/by-username/${closed.username}`,
      headers: as(sender)
    });
    expect((profile.json() as { canSendRequest: boolean }).canSendRequest).toBe(false);

    for (const target of [open, closed]) {
      const sent = await app.inject({
        method: 'POST',
        url: '/v1/friends/requests',
        headers: as(sender),
        payload: { username: `@${target.username.toUpperCase()}` }
      });
      expect(sent.statusCode).toBe(202);
    }
    const pending = async (who: Runner) =>
      (
        (
          await app.inject({ method: 'GET', url: '/v1/friends/requests', headers: as(who) })
        ).json() as { data: unknown[] }
      ).data.length;
    expect(await pending(open)).toBe(1);
    expect(await pending(closed)).toBe(0);
  });
});

describePostgis('friendships respect a block', () => {
  const pendingRequest = async (sender: Runner, recipient: Runner) =>
    (
      await db.query<{ id: string }>(
        `INSERT INTO friend_requests (requester_account_id, addressee_account_id)
         VALUES ($1, $2) RETURNING id`,
        [sender.id, recipient.id]
      )
    ).rows[0]!.id;

  const accept = (recipient: Runner, requestId: string) =>
    app.inject({
      method: 'POST',
      url: `/v1/friends/requests/${requestId}/respond`,
      headers: as(recipient),
      payload: { accept: true }
    });

  const friendshipRows = (left: Runner, right: Runner) =>
    db.query('SELECT 1 FROM friendships WHERE account_id = ANY($1::uuid[])', [[left.id, right.id]]);

  it('refuses a pending request if a block already exists in either direction', async () => {
    for (const reverse of [false, true]) {
      const sender = await runner();
      const recipient = await runner();
      const request = await pendingRequest(sender, recipient);
      await db.query(
        'INSERT INTO blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)',
        [reverse ? recipient.id : sender.id, reverse ? sender.id : recipient.id]
      );

      expect((await accept(recipient, request)).statusCode).toBe(404);
      expect((await friendshipRows(sender, recipient)).rows).toEqual([]);
    }
  });

  it('keeps an acceptance invisible until the friendship lands and lets a concurrent block remove it', async () => {
    const sender = await runner();
    const recipient = await runner();
    const requestId = await pendingRequest(sender, recipient);
    const lock = await db.connect();
    let answer: ReturnType<typeof accept> | undefined;
    let block: PromiseLike<{ statusCode: number }> | undefined;
    try {
      await lock.query('BEGIN');
      await lock.query('LOCK TABLE friendships IN SHARE MODE');
      answer = accept(recipient, requestId);
      let writing = false;
      for (let attempt = 0; attempt < 150 && !writing; attempt += 1) {
        const waiters = await db.query<{ waiting: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM pg_locks
           WHERE relation = 'friendships'::regclass AND mode = 'RowExclusiveLock'
             AND NOT granted) AS waiting`
        );
        writing = waiters.rows[0]!.waiting;
        if (!writing) await delay(20);
      }
      expect(writing).toBe(true);
      const request = await db.query<{ status: string }>(
        'SELECT status FROM friend_requests WHERE id = $1',
        [requestId]
      );
      expect(request.rows[0]!.status).toBe('pending');
      block = app.inject({
        method: 'POST',
        url: '/v1/blocks',
        headers: as(recipient),
        payload: { accountId: sender.id }
      });
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
      await Promise.all([answer, block]);
    }
    expect((await answer)?.statusCode).toBe(204);
    expect((await block)?.statusCode).toBe(200);
    expect((await friendshipRows(sender, recipient)).rows).toEqual([]);
  });

  it('hides both directions of a friendship that outlasted a block', async () => {
    const left = await runner();
    const right = await runner();
    await befriend(left, right);
    const friends = async (who: Runner) =>
      (await app.inject({ method: 'GET', url: '/v1/friends', headers: as(who) })).json() as {
        data: { id: string }[];
      };

    expect((await friends(left)).data.map(({ id }) => id)).toEqual([right.id]);
    expect((await friends(right)).data.map(({ id }) => id)).toEqual([left.id]);

    await db.query('INSERT INTO blocks (blocker_account_id, blocked_account_id) VALUES ($1, $2)', [
      left.id,
      right.id
    ]);
    expect((await friends(left)).data).toEqual([]);
    expect((await friends(right)).data).toEqual([]);
  });
});

describePostgis('the friend board switch (ADR-0014, control 10)', () => {
  const boardIds = async (who: Runner) =>
    (
      (
        await app.inject({ method: 'GET', url: '/v1/friends/standings', headers: as(who) })
      ).json() as { entries: { profile: { id: string } }[] }
    ).entries.map((entry) => entry.profile.id);

  it('takes a runner off their friends’ board, and shows them no board, when turned off', async () => {
    const tag = suffix();
    const one = await runner(`p${tag}`);
    const two = await runner(`q${tag}`);
    await befriend(one, two);
    expect(await boardIds(one)).toEqual(expect.arrayContaining([one.id, two.id]));

    await settle(two, { friendBoard: false });
    expect(await boardIds(one)).toEqual([one.id]);
    expect(await boardIds(two)).toEqual([]);
  });
});

describePostgis('friend invite links and QR codes (SI.3)', () => {
  const createInvite = async (who: Runner) =>
    (await app.inject({ method: 'POST', url: '/v1/invites', headers: as(who) })).json() as {
      token: string;
      link: string;
    };
  const accept = (who: Runner, token: string) =>
    app.inject({ method: 'POST', url: `/v1/invites/${token}/accept`, headers: as(who) });

  it('makes the opener a friend, even of an only-me profile, and only once', async () => {
    const tag = suffix();
    const inviter = await runner(`i${tag}`);
    const guest = await runner(`g${tag}`);
    await settle(inviter, { profileVisibility: 'only_me' });

    const invite = await createInvite(inviter);
    expect(invite.link).toBe(`runsphere://invite/${invite.token}`);

    const preview = await app.inject({
      method: 'GET',
      url: `/v1/invites/${invite.token}`,
      headers: as(guest)
    });
    expect(preview.statusCode).toBe(200);
    expect((preview.json() as { inviter: { username: string } }).inviter.username).toBe(
      inviter.username
    );

    const first = await accept(guest, invite.token);
    expect(first.json()).toMatchObject({ status: 'friends' });
    expect((await accept(guest, invite.token)).json()).toMatchObject({ status: 'already_friends' });
    // Now friends, the only-me profile is still not shown on search or by link.
    expect(await profileStatus(guest, inviter.username)).toBe(404);
    const friends = await app.inject({ method: 'GET', url: '/v1/friends', headers: as(guest) });
    expect(friends.body).toContain(inviter.id);

    expect((await accept(inviter, invite.token)).statusCode).toBe(409);
  });

  it('refuses an old link after a new one, an expired link, and a blocked pair', async () => {
    const tag = suffix();
    const inviter = await runner(`j${tag}`);
    const guest = await runner(`k${tag}`);
    const old = await createInvite(inviter);
    const fresh = await createInvite(inviter);
    expect((await accept(guest, old.token)).statusCode).toBe(404);

    await db.query(
      `UPDATE friend_invites SET expires_at = now() - interval '1 minute'
       WHERE account_id = $1 AND revoked_at IS NULL`,
      [inviter.id]
    );
    expect((await accept(guest, fresh.token)).statusCode).toBe(404);

    const third = await createInvite(inviter);
    await app.inject({
      method: 'POST',
      url: '/v1/blocks',
      headers: as(inviter),
      payload: { accountId: guest.id }
    });
    expect((await accept(guest, third.token)).statusCode).toBe(404);
  });

  it('leaves no friendship when accepting an invite races a block', async () => {
    const inviter = await runner('racei');
    const guest = await runner('raceg');
    const invite = await createInvite(inviter);
    const lock = await db.connect();
    let acceptance: ReturnType<typeof accept> | undefined;
    let block: ReturnType<typeof app.inject> | undefined;
    try {
      await lock.query('BEGIN');
      // Pause the friendship write after acceptance takes its account-pair
      // lock; the block then queues on those same accounts. On release it must
      // remove the accepted friendship before committing.
      await lock.query('LOCK TABLE friendships IN SHARE MODE');
      acceptance = accept(guest, invite.token);
      await delay(50);
      block = app.inject({
        method: 'POST',
        url: '/v1/blocks',
        headers: as(inviter),
        payload: { accountId: guest.id }
      });
      await delay(50);
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
    }
    expect((await acceptance)?.statusCode).toBe(200);
    expect((await block)?.statusCode).toBe(200);
    const friendships = await db.query(
      'SELECT 1 FROM friendships WHERE account_id = ANY($1::uuid[])',
      [[inviter.id, guest.id]]
    );
    expect(friendships.rows).toEqual([]);
  });

  it('serializes invite rotation with acceptance without a deadlock', async () => {
    const inviter = await runner('rotatei');
    const guest = await runner('rotateg');
    const first = await createInvite(inviter);

    // Both operations now acquire the inviter account before touching invite
    // rows. Running them together exercises the parent-before-child ordering
    // and leaves either a successful friendship or an expired old link, never
    // a 500/deadlock.
    const [rotation, acceptance] = await Promise.all([
      app.inject({ method: 'POST', url: '/v1/invites', headers: as(inviter) }),
      accept(guest, first.token)
    ]);
    expect(rotation.statusCode).toBe(201);
    expect([200, 404]).toContain(acceptance.statusCode);
    const live = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM friend_invites
       WHERE account_id = $1 AND revoked_at IS NULL`,
      [inviter.id]
    );
    expect(live.rows[0]?.count).toBe('1');
  });
});
