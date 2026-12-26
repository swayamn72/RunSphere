/**
 * Load test: what the API does with N runners using the app at once.
 *
 * Needs an isolated local database named turfr_load (migrated), the built API
 * listening on LOAD_API_URL, and the worker for the seeded runs.
 *
 *   tsx scripts/load-test.ts seed            accounts, friendships, runs over HTTP
 *   tsx scripts/load-test.ts claim           claims the derived loops
 *   tsx scripts/load-test.ts run 250 30 5    runners, seconds, think time in seconds
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { activityFinalizeChecksumInput } from '@runsphere/contracts';
import { createDatabase } from '@runsphere/db';
import { chunkHash } from '../src/activity.js';
import { createAccessToken } from '../src/auth.js';

const url = new URL(process.env.DATABASE_URL ?? '');
assert(
  ['127.0.0.1', 'localhost'].includes(url.hostname) && url.pathname === '/turfr_load',
  'Set DATABASE_URL to an isolated local turfr_load database.'
);
const secret = process.env.AUTH_TOKEN_SECRET ?? '';
const api = process.env.LOAD_API_URL ?? 'http://127.0.0.1:3901';
assert(['127.0.0.1', 'localhost'].includes(new URL(api).hostname), 'The API must be local.');
const db = createDatabase(url.href);
const RUNNERS = 500;

type Sample = { name: string; ms: number; status: number };
const send = async (
  samples: Sample[],
  name: string,
  method: string,
  path: string,
  token: string,
  body?: object,
  headers: Record<string, string> = {}
) => {
  const started = performance.now();
  let status = 0;
  let text = '';
  try {
    const response = await fetch(api + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(25_000)
    });
    status = response.status;
    text = await response.text();
  } catch {
    status = 0;
  }
  samples.push({ name, ms: performance.now() - started, status });
  return { status, json: () => JSON.parse(text) as Record<string, unknown>, text };
};

/** A 1 Hz square lap, `side` metres a side, on a grid so neighbours touch and overlap. */
const lap = (index: number, side: number, start: number) => {
  const south = 18.95 + Math.floor(index / 25) * 0.0022;
  const west = 72.82 + (index % 25) * 0.0024;
  const speed = 2.7 + (index % 7) * 0.12;
  const total = Math.ceil((side * 4) / speed);
  return Array.from({ length: total + 1 }, (_, second) => {
    const at = Math.min(side * 4, second * speed);
    const leg = Math.min(3, Math.floor(at / side));
    const along = at - leg * side;
    const [x, y] = (
      [
        [along, 0],
        [side, along],
        [side - along, side],
        [0, side - along]
      ] as const
    )[leg]!;
    return {
      latitude: south + y / 111_320 + Math.sin(second) * 0.00001,
      longitude: west + x / 105_300 + Math.cos(second) * 0.00001,
      recordedAt: new Date(start + second * 1000).toISOString(),
      accuracyMeters: 5
    };
  });
};

const uploadRun = async (samples: Sample[], token: string, points: ReturnType<typeof lap>) => {
  const created = await send(
    samples,
    'run: create',
    'POST',
    '/v1/activities',
    token,
    { movementType: 'run' },
    { 'idempotency-key': randomUUID() }
  );
  if (created.status >= 300 || created.status === 0) return undefined;
  const id = created.json().id as string;
  const checksums: { sequence: number; checksum: string }[] = [];
  for (let sequence = 0; sequence * 500 < points.length; sequence += 1) {
    const chunk = { sequence, points: points.slice(sequence * 500, (sequence + 1) * 500) };
    const checksum = chunkHash(chunk);
    await send(samples, 'run: chunk', 'PUT', `/v1/activities/${id}/chunks`, token, chunk, {
      'x-chunk-checksum': checksum
    });
    checksums.push({ sequence, checksum });
  }
  await send(samples, 'run: finalize', 'POST', `/v1/activities/${id}/finalize`, token, {
    expectedChunkCount: checksums.length,
    checksum: createHash('sha256').update(activityFinalizeChecksumInput(checksums)).digest('hex')
  });
  return id;
};

const pool = async <T>(
  items: readonly T[],
  size: number,
  work: (item: T, i: number) => unknown
) => {
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        await work(items[i]!, i);
      }
    })
  );
};

const accounts = async () =>
  (
    await db.query<{ id: string; username: string }>(
      `SELECT id, username FROM accounts WHERE username LIKE 'load\\_%' ORDER BY username`
    )
  ).rows;

const report = (samples: Sample[], seconds: number) => {
  const groups = new Map<string, Sample[]>();
  for (const sample of samples)
    groups.set(sample.name, [...(groups.get(sample.name) ?? []), sample]);
  const line = (name: string, rows: Sample[]) => {
    const ms = rows.map((row) => row.ms).sort((a, b) => a - b);
    const at = (q: number) => Math.round(ms[Math.min(ms.length - 1, Math.floor(ms.length * q))]!);
    const bad = rows.filter((row) => row.status === 0 || row.status >= 400);
    const codes = [...new Set(bad.map((row) => row.status))].join(',');
    return {
      name,
      n: rows.length,
      p50: at(0.5),
      p95: at(0.95),
      p99: at(0.99),
      max: at(1),
      failed: bad.length,
      codes
    };
  };
  console.table([...groups].map(([name, rows]) => line(name, rows)).sort((a, b) => b.p95 - a.p95));
  console.table([line('ALL', samples)]);
  console.log(`${(samples.length / seconds).toFixed(0)} requests/s`);
};

const seed = async () => {
  await db.query(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version, username)
     SELECT 'load' || n || '@example.test', 'x', now(), 'load', 'load_' || lpad(n::text, 4, '0')
     FROM generate_series(1, $1::int) n ON CONFLICT DO NOTHING`,
    [RUNNERS]
  );
  await db.query(
    `INSERT INTO profiles (account_id, display_name, cosmetic)
     SELECT id, username, '{"avatarKey":"default"}' FROM accounts WHERE username LIKE 'load\\_%' ON CONFLICT DO NOTHING`
  );
  const rows = await accounts();
  // Ten friends each, both directions.
  await db.query(
    `WITH r AS (SELECT id, row_number() OVER (ORDER BY username) - 1 AS n FROM accounts
                WHERE username LIKE 'load\\_%'),
     pairs AS (SELECT a.id AS x, b.id AS y FROM r a JOIN r b
               ON (b.n - a.n + $1) % $1 BETWEEN 1 AND 5)
     INSERT INTO friendships (account_id, friend_account_id)
     SELECT x, y FROM pairs UNION SELECT y, x FROM pairs ON CONFLICT DO NOTHING`,
    [RUNNERS]
  );
  const samples: Sample[] = [];
  const started = performance.now();
  await pool(rows, 16, async (account, i) => {
    const token = createAccessToken(account.id, secret);
    const now = Date.now();
    await uploadRun(samples, token, lap(i, 250, now - 3 * 3_600_000 - i * 1000));
    await uploadRun(samples, token, lap(i, 900, now - 30 * 3_600_000 - i * 1000));
  });
  report(samples, (performance.now() - started) / 1000);
};

const claim = async () => {
  const loops = await db.query<{ id: string; account_id: string }>(
    `SELECT DISTINCT ON (s.account_id) s.id, s.account_id FROM activity_submissions s
     JOIN activity_validation_outputs o ON o.activity_id = s.id
     WHERE s.status = 'derived' ORDER BY s.account_id, o.distance_meters`
  );
  const samples: Sample[] = [];
  const started = performance.now();
  const outcomes = new Map<string, number>();
  await pool(loops.rows, 8, async (loop) => {
    const token = createAccessToken(loop.account_id, secret);
    const answer = await send(samples, 'claim', 'POST', '/v1/territory/claims', token, {
      activityId: loop.id
    });
    const body = answer.status === 200 ? answer.json() : {};
    const key = body.claimed ? 'claimed' : String(body.refusal ?? answer.text.slice(0, 80));
    outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
  });
  report(samples, (performance.now() - started) / 1000);
  console.log(Object.fromEntries(outcomes));
};

const run = async (runners: number, seconds: number, think: number) => {
  const rows = (await accounts()).slice(0, runners);
  const samples: Sample[] = [];
  const until = performance.now() + seconds * 1000;
  const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
  await Promise.all(
    rows.map(async (account, i) => {
      const token = createAccessToken(account.id, secret);
      const get = (path: string) => send(samples, `GET ${path.split('?')[0]}`, 'GET', path, token);
      const south = 18.94 + (i % 20) * 0.0022;
      const box = `west=72.81&south=${south}&east=72.86&north=${south + 0.05}`;
      // Each screen fires its reads together, as the app does.
      const screens: [number, () => Promise<unknown>][] = [
        [
          30,
          () =>
            Promise.all(
              [
                '/v1/progression',
                '/v1/goals/weekly',
                '/v1/territory/claims/summary',
                '/v1/activities',
                '/v1/notifications',
                '/v1/quests'
              ].map(get)
            )
        ],
        [
          35,
          () =>
            Promise.all(
              [
                `/v1/territory/claims?${box}`,
                '/v1/territory/claims/summary',
                '/v1/territory/events'
              ].map(get)
            )
        ],
        [10, () => Promise.all([get('/v1/territory/leaderboard')])],
        [
          10,
          () => Promise.all(['/v1/friends', '/v1/friends/standings', '/v1/boards/global'].map(get))
        ],
        [
          12,
          () =>
            Promise.all(
              ['/v1/profile', '/v1/runs/training', '/v1/runs', '/v1/achievements'].map(get)
            )
        ],
        [
          3,
          () =>
            uploadRun(
              samples,
              token,
              lap(i + 100, 900, Date.now() - 2 * 3_600_000 - Math.floor(Math.random() * 1e6))
            )
        ]
      ];
      await sleep(Math.random() * think * 1000);
      while (performance.now() < until) {
        let pick = Math.random() * 100;
        const screen = screens.find(([weight]) => (pick -= weight) < 0) ?? screens[0]!;
        await screen[1]();
        await sleep(think * 1000 * (0.5 + Math.random()));
      }
    })
  );
  report(samples, seconds);
};

const [mode, ...rest] = process.argv.slice(2);
try {
  if (mode === 'seed') await seed();
  else if (mode === 'claim') await claim();
  else await run(Number(rest[0] ?? 250), Number(rest[1] ?? 30), Number(rest[2] ?? 5));
} finally {
  await db.end();
}
