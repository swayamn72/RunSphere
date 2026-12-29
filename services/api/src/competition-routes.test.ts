import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { buildApp } from './app.js';
import { createAccessToken } from './auth.js';

const SECRET = 'competition-routes-test-secret';
const ME = '00000000-0000-4000-8000-00000000000a';
const RAVI = '00000000-0000-4000-8000-00000000000b';
const COMPETITION = '00000000-0000-4000-8000-0000000000f1';

const competitionRow = (overrides: Record<string, unknown> = {}) => ({
  id: COMPETITION,
  title: 'September steady week',
  mode: 'active_minutes',
  status: 'published',
  period_start: '2026-09-07',
  period_end: '2026-09-14',
  min_prior_active_weeks: 0,
  rewards: 'A cosmetic badge',
  dispute_period_hours: 48,
  rule_version: 1,
  created_at: new Date('2026-09-01T04:00:00.000Z'),
  closed_at: null,
  ...overrides
});

/** Far ahead, because entry is refused once the window has really ended. */
const upcomingRow = (overrides: Record<string, unknown> = {}) =>
  competitionRow({ period_start: '2999-09-07', period_end: '2999-09-14', ...overrides });

interface Participant {
  account_id: string;
  display_name: string | null;
  cosmetic: { avatarKey: string } | null;
  activity_visibility: string;
  blocked_either_way: boolean;
  stored_score: number | null;
  stored_rank: number | null;
}

const participantRow = (
  accountId: string,
  displayName: string | null,
  extras: Partial<Participant> = {}
): Participant => ({
  account_id: accountId,
  display_name: displayName,
  cosmetic: displayName ? { avatarKey: 'loop-1' } : null,
  activity_visibility: 'private',
  blocked_either_way: false,
  stored_score: null,
  stored_rank: null,
  ...extras
});

/**
 * What the standings page query answers, from the ranks the route sends it or,
 * once closed, the stored ones. `concurrent-requests.integration.test.ts` runs
 * the real SQL.
 */
const standingsPage = (participants: Participant[], values: readonly unknown[] = []) => {
  const [, reader, ids, scores, ranks] = values as [
    string,
    string,
    string[] | undefined,
    number[],
    number[]
  ];
  return participants
    .filter((row) => !row.blocked_either_way)
    .flatMap((row) => {
      const index = ids?.indexOf(row.account_id);
      const score = index === undefined ? row.stored_score : scores[index];
      const rank = index === undefined ? row.stored_rank : ranks[index];
      return typeof score === 'number' && typeof rank === 'number' ? [{ ...row, score, rank }] : [];
    })
    .sort(
      (left, right) =>
        left.rank - right.rank ||
        (left.display_name ?? '').localeCompare(right.display_name ?? '') ||
        left.account_id.localeCompare(right.account_id)
    )
    .map((row, index) => ({ ...row, place: index + 1 }))
    .filter((row) => row.place <= 500 || row.account_id === reader);
};

interface Stubs {
  roles?: { role: string }[];
  competitions?: Record<string, unknown>[];
  /** The single-competition lookup; `[]` means no such competition. */
  competition?: Record<string, unknown>[];
  counts?: { count: string; enrolled: boolean };
  priorWeeks?: string;
  participants?: Participant[];
  activities?: Record<string, unknown>[];
  rule?: Record<string, unknown>[];
  changed?: Record<string, unknown>[];
  /** Live sanctions on the caller. */
  sanctions?: Record<string, unknown>[];
  /** Runs as the row lock is granted, standing in for a wait. */
  onLock?: () => void;
}

const fakeDatabase = (stubs: Stubs = {}) => {
  const calls: { sql: string; values: readonly unknown[] | undefined }[] = [];
  const respond = (sql: string, values?: readonly unknown[]) => {
    if (sql.includes('FROM staff_role_assignments')) return { rows: stubs.roles ?? [] };
    if (sql.includes("kind = 'competition'"))
      return {
        rows: stubs.rule ?? [
          {
            version: 1,
            definition: {
              dailyCapMinutes: 240,
              minMinutesPerActiveDay: 1,
              lengthDays: [7, 14, 30],
              modes: ['active_minutes', 'active_days']
            }
          }
        ]
      };
    if (sql.includes('count(DISTINCT date_trunc'))
      return { rows: [{ weeks: stubs.priorWeeks ?? '10' }] };
    if (sql.includes('FROM competitions competition')) return { rows: stubs.competitions ?? [] };
    if (sql.includes('INSERT INTO competitions') || sql.includes('UPDATE competitions SET'))
      return { rows: stubs.changed ?? [competitionRow()] };
    if (sql.includes('SELECT kind, statement, expires_at, revoked_at FROM sanctions'))
      return { rows: stubs.sanctions ?? [] };
    if (sql.includes('FROM competitions WHERE id = $1 FOR UPDATE')) {
      stubs.onLock?.();
      return { rows: stubs.competition ?? [upcomingRow()] };
    }
    if (sql.includes('FROM competitions WHERE id'))
      return { rows: stubs.competition ?? [competitionRow()] };
    if (sql.includes('row_number() OVER'))
      return { rows: standingsPage(stubs.participants ?? [], values) };
    if (sql.includes('FROM competition_enrollments enrollment'))
      return { rows: stubs.participants ?? [] };
    if (sql.includes('FROM competition_enrollments WHERE competition_id'))
      return {
        rows: [
          {
            participant_count: stubs.counts?.count ?? '3',
            enrolled: stubs.counts?.enrolled ?? true
          }
        ]
      };
    if (sql.includes('FROM activity_submissions')) {
      const asked = new Set(values?.[0] as string[]);
      return {
        rows: (stubs.activities ?? []).filter((row) => asked.has(row['account_id'] as string))
      };
    }
    return { rows: [] };
  };
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    calls.push({ sql, values });
    return respond(sql, values);
  });
  /** What ran on the transaction's own connection, in order. */
  const clientSql: string[] = [];
  const client = {
    query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
      clientSql.push(sql);
      return query(sql, values);
    }),
    release: vi.fn()
  };
  return {
    query,
    calls,
    clientSql,
    connect: vi.fn(async () => client),
    end: vi.fn(async () => undefined),
    sql: () => calls.map((call) => call.sql).join('\n'),
    database(): Database {
      return this as unknown as Database;
    }
  };
};

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const appWith = (db: ReturnType<typeof fakeDatabase>) => {
  const app = buildApp({ db: db.database(), authSecret: SECRET });
  apps.push(app);
  return app;
};

const auth = { authorization: `Bearer ${createAccessToken(ME, SECRET)}` };

describe('GET /v1/competitions', () => {
  it('lists announced competitions with the reader own state and eligibility', async () => {
    const db = fakeDatabase({
      competitions: [competitionRow({ participant_count: '12', enrolled: true })],
      priorWeeks: '6'
    });
    const response = await appWith(db).inject({
      method: 'GET',
      url: '/v1/competitions',
      headers: auth
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([
      expect.objectContaining({
        id: COMPETITION,
        title: 'September steady week',
        status: 'published',
        rewards: 'A cosmetic badge',
        disputePeriodHours: 48,
        participantCount: 12,
        enrolled: true,
        eligible: true
      })
    ]);
    // A draft has not been announced, so it is never in a member's list.
    const list = db.calls.find((call) => call.sql.includes('FROM competitions competition'))!;
    expect(list.sql).toContain("competition.status <> 'draft'");
  });

  it('reports ineligibility rather than hiding a competition the reader cannot enter', async () => {
    const db = fakeDatabase({
      competitions: [competitionRow({ min_prior_active_weeks: 8, participant_count: '2' })],
      priorWeeks: '3'
    });
    const response = await appWith(db).inject({
      method: 'GET',
      url: '/v1/competitions',
      headers: auth
    });

    const entry = response.json().data[0];
    expect(entry.eligible).toBe(false);
    expect(entry.minPriorActiveWeeks).toBe(8);
  });

  it('publishes the dispute deadline once the window has closed', async () => {
    const db = fakeDatabase({
      competitions: [
        competitionRow({
          status: 'closed',
          closed_at: new Date('2026-09-14T00:00:00.000Z'),
          participant_count: '4'
        })
      ]
    });
    const response = await appWith(db).inject({
      method: 'GET',
      url: '/v1/competitions',
      headers: auth
    });

    expect(response.json().data[0].disputeEndsAt).toBe('2026-09-16T00:00:00.000Z');
  });
});

describe('PUT /v1/competitions/:competitionId/enrollment', () => {
  const enroll = (db: ReturnType<typeof fakeDatabase>, enrolled: boolean) =>
    appWith(db).inject({
      method: 'PUT',
      url: `/v1/competitions/${COMPETITION}/enrollment`,
      headers: auth,
      payload: { enrolled }
    });

  it('enters the reader and reopens a place they withdrew from', async () => {
    const db = fakeDatabase({ counts: { count: '4', enrolled: true } });
    const response = await enroll(db, true);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ enrolled: true, participantCount: 4 });
    const insert = db.calls.find((call) =>
      call.sql.includes('INSERT INTO competition_enrollments')
    )!;
    expect(insert.sql).toContain('DO UPDATE SET withdrawn_at = NULL');
  });

  it('records a withdrawal rather than deleting the entry', async () => {
    const db = fakeDatabase({ counts: { count: '3', enrolled: false } });
    const response = await enroll(db, false);

    expect(response.statusCode).toBe(200);
    expect(response.json().enrolled).toBe(false);
    expect(db.sql()).toContain('UPDATE competition_enrollments SET withdrawn_at = now()');
    expect(db.sql()).not.toContain('DELETE FROM competition_enrollments');
  });

  it('refuses an entry that misses the published eligibility band, and says which', async () => {
    const db = fakeDatabase({
      competition: [upcomingRow({ min_prior_active_weeks: 8 })],
      priorWeeks: '2'
    });
    const response = await enroll(db, true);

    expect(response.statusCode).toBe(403);
    expect(response.json().message).toContain('8 earlier active weeks');
    expect(db.sql()).not.toContain('INSERT INTO competition_enrollments');
  });

  it('lets an ineligible account withdraw, because leaving is never gated', async () => {
    const db = fakeDatabase({
      competition: [upcomingRow({ min_prior_active_weeks: 8 })],
      priorWeeks: '2',
      counts: { count: '1', enrolled: false }
    });
    const response = await enroll(db, false);

    expect(response.statusCode).toBe(200);
    expect(db.sql()).toContain('UPDATE competition_enrollments SET withdrawn_at = now()');
  });

  it('refuses an entry once the window has closed', async () => {
    const db = fakeDatabase({ competition: [competitionRow({ status: 'closed' })] });
    const response = await enroll(db, true);

    expect(response.statusCode).toBe(409);
    expect(db.sql()).not.toContain('INSERT INTO competition_enrollments');
  });

  it.each([true, false])(
    'locks, writes, audits and counts in one transaction (enrolled: %s)',
    async (enrolled) => {
      const db = fakeDatabase();
      expect((await enroll(db, enrolled)).statusCode).toBe(200);

      const steps = [
        'BEGIN',
        'FOR UPDATE',
        enrolled ? 'INSERT INTO competition_enrollments' : 'UPDATE competition_enrollments SET',
        'INSERT INTO privacy_audit_events',
        'FROM competition_enrollments WHERE competition_id',
        'COMMIT'
      ].map((step) => db.clientSql.findIndex((sql) => sql.includes(step)));
      expect(steps).not.toContain(-1);
      expect(steps).toEqual([...steps].sort((left, right) => left - right));
    }
  );

  it.each([true, false])(
    'refuses a change whose wait for the lock crossed Kolkata midnight (enrolled: %s)',
    async (enrolled) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const send = (onLock?: () => void) => {
        vi.setSystemTime(new Date('2026-09-13T18:29:59.999Z'));
        const db = fakeDatabase({
          competition: [competitionRow({ status: 'open' })],
          ...(onLock ? { onLock } : {})
        });
        const response = appWith(db).inject({
          method: 'PUT',
          url: `/v1/competitions/${COMPETITION}/enrollment`,
          headers: { authorization: `Bearer ${createAccessToken(ME, SECRET)}` },
          payload: { enrolled }
        });
        return { db, response };
      };

      expect((await send().response).statusCode).toBe(200);

      const late = send(() => vi.setSystemTime(new Date('2026-09-13T18:30:00.000Z')));
      expect((await late.response).statusCode).toBe(409);
      expect(late.db.sql()).not.toContain('INTO competition_enrollments');
      expect(late.db.sql()).not.toContain('UPDATE competition_enrollments');
      expect(late.db.sql()).not.toContain('privacy_audit_events');
    }
  );

  it('refuses entry to a paused account, which may still withdraw', async () => {
    const sanctions = [
      {
        kind: 'social_suspension',
        statement: 'Sharing is paused.',
        expires_at: null,
        revoked_at: null
      }
    ];
    const entering = fakeDatabase({ sanctions });
    const refused = await enroll(entering, true);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ message: 'Sharing is paused.' });
    expect(entering.sql()).not.toContain('INSERT INTO competition_enrollments');

    expect((await enroll(fakeDatabase({ sanctions }), false)).statusCode).toBe(200);
  });

  it('does not admit a draft exists', async () => {
    const db = fakeDatabase({ competition: [competitionRow({ status: 'draft' })] });
    const response = await enroll(db, true);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ message: 'Competition not found' });
  });
});

describe('GET /v1/competitions/:competitionId/standings', () => {
  const standings = (db: ReturnType<typeof fakeDatabase>) =>
    appWith(db).inject({
      method: 'GET',
      url: `/v1/competitions/${COMPETITION}/standings`,
      headers: auth
    });

  it('shows nothing to somebody who has not entered', async () => {
    const db = fakeDatabase({ counts: { count: '5', enrolled: false } });
    const response = await standings(db);

    expect(response.statusCode).toBe(200);
    expect(response.json().entries).toEqual([]);
    // Reading the other participants' scores means having entered yourself.
    expect(db.sql()).not.toContain('FROM competition_enrollments enrollment');
  });

  it('ranks live scores while the window is open', async () => {
    const db = fakeDatabase({
      competition: [competitionRow({ status: 'open' })],
      participants: [participantRow(ME, 'Maya'), participantRow(RAVI, 'Ravi')],
      activities: [
        {
          account_id: RAVI,
          active_duration_seconds: 200 * 60,
          scored_at: new Date('2026-09-08T05:00:00.000Z')
        },
        {
          account_id: ME,
          active_duration_seconds: 120 * 60,
          scored_at: new Date('2026-09-09T05:00:00.000Z')
        }
      ]
    });
    const response = await standings(db);

    const body = response.json();
    expect(body.live).toBe(true);
    expect(body.provisional).toBe(false);
    expect(body.entries).toEqual([
      {
        profile: expect.objectContaining({ id: RAVI, displayName: 'Ravi' }),
        rank: 1,
        score: 200,
        isSelf: false
      },
      {
        profile: expect.objectContaining({ id: ME, displayName: 'Maya' }),
        rank: 2,
        score: 120,
        isSelf: true
      }
    ]);
  });

  it('reads the stored result once closed and says it is still provisional', async () => {
    const db = fakeDatabase({
      competition: [
        competitionRow({ status: 'closed', closed_at: new Date('2026-09-14T00:00:00.000Z') })
      ],
      participants: [
        participantRow(ME, 'Maya', { stored_score: 120, stored_rank: 2 }),
        participantRow(RAVI, 'Ravi', { stored_score: 200, stored_rank: 1 })
      ]
    });
    const response = await standings(db);

    const body = response.json();
    expect(body.live).toBe(false);
    expect(body.provisional).toBe(true);
    expect(body.entries.map((entry: { rank: number }) => entry.rank)).toEqual([1, 2]);
    // A closed window is history: nothing is scored again from activity. The
    // only activity read left is the eligibility history behind the summary,
    // which never joins the validation outputs a score is derived from.
    expect(db.sql()).not.toContain('activity_validation_outputs');
  });

  it('stops calling a finalized result provisional', async () => {
    const db = fakeDatabase({
      competition: [
        competitionRow({ status: 'finalized', closed_at: new Date('2026-09-14T00:00:00.000Z') })
      ],
      participants: [participantRow(ME, 'Maya', { stored_score: 120, stored_rank: 1 })]
    });

    expect((await standings(db)).json().provisional).toBe(false);
  });

  it('hides a blocked participant in either direction', async () => {
    const db = fakeDatabase({
      competition: [competitionRow({ status: 'open' })],
      participants: [
        participantRow(ME, 'Maya'),
        participantRow(RAVI, 'Ravi', { blocked_either_way: true })
      ]
    });
    const response = await standings(db);

    expect(
      response.json().entries.map((entry: { profile: { id: string } }) => entry.profile.id)
    ).toEqual([ME]);
  });

  const numbered = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const WINNER = numbered(900);
  const BLOCKED = numbered(901);
  const ran = (accountId: string, minutes: number) => ({
    account_id: accountId,
    active_duration_seconds: minutes * 60,
    scored_at: new Date('2026-09-08T05:00:00.000Z')
  });

  it.each(['open', 'closed'])(
    'ranks a field of over 500 before cutting the list (%s)',
    async (status) => {
      const others = Array.from({ length: 600 }, (_, index) => numbered(index));
      // The reader is read first and the winner last, so a cut before the
      // ranking would lose the winner.
      const stored = (score: number, rank: number): Partial<Participant> =>
        status === 'closed' ? { stored_score: score, stored_rank: rank } : {};
      const db = fakeDatabase({
        competition: [competitionRow({ status })],
        participants: [
          participantRow(ME, 'Maya', stored(0, 603)),
          ...others.map((id) => participantRow(id, 'Runner', stored(10, 3))),
          participantRow(BLOCKED, 'Hidden', { blocked_either_way: true, ...stored(200, 1) }),
          participantRow(WINNER, 'Zoya', stored(100, 2))
        ],
        activities: [...others.map((id) => ran(id, 10)), ran(BLOCKED, 200), ran(WINNER, 100)]
      });
      const body = (await standings(db)).json();

      expect(body.entries).toHaveLength(500);
      expect(body.entries[0]).toMatchObject({ profile: { id: WINNER }, rank: 2, score: 100 });
      // Equal ranks and names fall back to the account id.
      expect(
        body.entries.slice(1).map((entry: { profile: { id: string } }) => entry.profile.id)
      ).toEqual(others.slice(0, 499));
      expect(body.entries.at(-1).rank).toBe(3);
      expect(body.me).toEqual({ rank: 603, score: 0 });
      expect(JSON.stringify(body)).not.toContain(BLOCKED);
    }
  );

  it.each([
    [1000, [1000]],
    [1001, [1000, 1]]
  ])('reads the runs of %i entrants in batches and ranks them together', async (size, batches) => {
    const ids = Array.from({ length: size }, (_, index) => numbered(index));
    const [first, last] = [ids[0]!, ids.at(-1)!];
    const db = fakeDatabase({
      competition: [competitionRow({ status: 'open' })],
      participants: ids.map((id) => participantRow(id, 'Runner')),
      activities: [ran(first, 50), ran(last, 90)]
    });
    const body = (await standings(db)).json();

    const reads = db.calls.filter((call) => call.sql.includes('activity_validation_outputs'));
    expect(reads.map((call) => (call.values![0] as string[]).length)).toEqual(batches);
    expect(
      body.entries
        .slice(0, 3)
        .map((entry: { rank: number; score: number; profile: { id: string } }) => [
          entry.profile.id,
          entry.rank,
          entry.score
        ])
    ).toEqual([
      [last, 1, 90],
      [first, 2, 50],
      [ids[1], 3, 0]
    ]);
  });

  it('shares a rank between equal live scores and sends no second copy of the reader', async () => {
    const db = fakeDatabase({
      competition: [competitionRow({ status: 'open' })],
      participants: [
        participantRow(ME, 'Maya'),
        participantRow(RAVI, 'Ravi'),
        participantRow(WINNER, 'Anu')
      ],
      activities: [ran(ME, 60), ran(RAVI, 90), ran(WINNER, 90)]
    });
    const body = (await standings(db)).json();

    expect(
      body.entries.map((entry: { rank: number; profile: { displayName: string } }) => [
        entry.rank,
        entry.profile.displayName
      ])
    ).toEqual([
      [1, 'Anu'],
      [1, 'Ravi'],
      [3, 'Maya']
    ]);
    expect(body).not.toHaveProperty('me');
  });

  it('never reads route, location, pace, or distance', async () => {
    const db = fakeDatabase({
      competition: [competitionRow({ status: 'open' })],
      participants: [participantRow(ME, 'Maya')]
    });
    await standings(db);

    const sql = db.sql();
    for (const forbidden of ['route', 'geom', 'latitude', 'longitude', 'distance_meters'])
      expect(sql).not.toContain(forbidden);
  });
});

describe('POST /v1/staff/competitions', () => {
  const schedule = (db: ReturnType<typeof fakeDatabase>, payload: Record<string, unknown>) =>
    appWith(db).inject({
      method: 'POST',
      url: '/v1/staff/competitions',
      headers: auth,
      payload
    });

  it('creates a draft, because announcing is a second deliberate act', async () => {
    const db = fakeDatabase({ roles: [{ role: 'season_operator' }] });
    const response = await schedule(db, {
      title: 'September steady week',
      mode: 'active_minutes',
      periodStart: '2026-09-07',
      lengthDays: 7,
      rewards: 'A cosmetic badge'
    });

    expect(response.statusCode).toBe(201);
    const insert = db.calls.find((call) => call.sql.includes('INSERT INTO competitions'))!;
    // The default status is `draft`, so nothing is announced by creating it.
    expect(insert.sql).not.toContain("'published'");
    expect(insert.sql).toContain('$3::date + $4');
    expect(db.sql()).toContain('staff_audit_events');
  });

  it('refuses an account with no operator role', async () => {
    const db = fakeDatabase({ roles: [{ role: 'support' }] });
    const response = await schedule(db, {
      title: 'Unauthorized event',
      mode: 'active_minutes',
      periodStart: '2026-09-07',
      lengthDays: 7
    });

    expect(response.statusCode).toBe(403);
    expect(db.sql()).not.toContain('INSERT INTO competitions');
  });

  it('answers 422 for a length the published rule does not allow', async () => {
    const db = fakeDatabase({ roles: [{ role: 'admin' }] });
    const response = await schedule(db, {
      title: 'Two-day sprint',
      mode: 'active_minutes',
      periodStart: '2026-09-07',
      lengthDays: 2
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().message).toContain('7, 14, 30');
  });

  it('answers 422 when no competition rule is published', async () => {
    const db = fakeDatabase({ roles: [{ role: 'admin' }], rule: [] });
    const response = await schedule(db, {
      title: 'Nothing to score by',
      mode: 'active_minutes',
      periodStart: '2026-09-07',
      lengthDays: 7
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ message: 'No competition rule is published' });
  });
});

describe('POST /v1/staff/competitions/:competitionId/status', () => {
  const change = (db: ReturnType<typeof fakeDatabase>, publish: boolean) =>
    appWith(db).inject({
      method: 'POST',
      url: `/v1/staff/competitions/${COMPETITION}/status`,
      headers: auth,
      payload: { publish }
    });

  it('announces a draft', async () => {
    const db = fakeDatabase({ roles: [{ role: 'season_operator' }] });
    const response = await change(db, true);

    expect(response.statusCode).toBe(200);
    const update = db.calls.find((call) => call.sql.includes('UPDATE competitions SET'))!;
    expect(update.sql).toContain("status = 'published'");
    // Publishing is one-way: only a draft can be announced.
    expect(update.sql).toContain("status = 'draft'");
  });

  it('cancels an announced competition without scoring it', async () => {
    const db = fakeDatabase({
      roles: [{ role: 'admin' }],
      changed: [competitionRow({ status: 'cancelled' })]
    });
    const response = await change(db, false);

    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('cancelled');
    expect(db.sql()).not.toContain('competition_results');
  });

  it('answers 409 when the competition is past the state for that change', async () => {
    const db = fakeDatabase({ roles: [{ role: 'admin' }], changed: [] });
    const response = await change(db, true);

    expect(response.statusCode).toBe(409);
  });

  it('answers 404 when there is no such competition at all', async () => {
    const db = fakeDatabase({ roles: [{ role: 'admin' }], changed: [], competition: [] });
    const response = await change(db, true);

    expect(response.statusCode).toBe(404);
  });

  it('refuses a member without an operator role', async () => {
    const db = fakeDatabase({ roles: [] });
    const response = await change(db, true);

    expect(response.statusCode).toBe(403);
    expect(db.sql()).not.toContain('UPDATE competitions SET');
  });
});
