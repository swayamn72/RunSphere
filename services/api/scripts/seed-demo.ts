/**
 * Local demo data: runs (and Turf) for one existing account, plus two demo
 * runners: one already a friend, one with a friend request waiting.
 *
 * Runs go through the real API (create → chunks → finalize) in-process, the
 * same path the app uses; run the worker afterwards to validate them and award
 * XP, achievements and claims' inputs. Local dev database only.
 *
 *   NODE_ENV=test DATABASE_URL=... npx tsx scripts/seed-demo.ts <username>
 *
 * Demo runners' passwords are written to `scripts/.seed-demo-accounts.json`
 * (excluded from git locally), never printed.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { activityFinalizeChecksumInput } from '@runsphere/contracts';
import { createDatabase } from '@runsphere/db';
import { LEGAL_POLICY_VERSION } from '@runsphere/domain';
import { buildApp } from '../src/app.js';
import { chunkHash } from '../src/activity.js';
import { createAccessToken } from '../src/auth.js';

type LatLng = readonly [number, number];
type Point = {
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters: number;
  altitudeMeters: number;
};

const SECRET = randomBytes(32).toString('hex');
const db = createDatabase(process.env.DATABASE_URL!);
const app = buildApp({ db, authSecret: SECRET });
const phase = process.argv[3] ?? 'runs';
const ACCOUNTS_FILE = new URL('./.seed-demo-accounts.json', import.meta.url);
const CLAIMS_FILE = new URL('./.seed-demo-claims.json', import.meta.url);

// --- Routes (real Mumbai running spots) ---------------------------------
const routes = {
  marineDrive: [
    [18.9258, 72.8236],
    [18.9302, 72.8229],
    [18.9352, 72.8226],
    [18.9402, 72.8228],
    [18.9446, 72.8214],
    [18.949, 72.819],
    [18.9532, 72.8158]
  ],
  bandra: [
    [19.0426, 72.8194],
    [19.0468, 72.8199],
    [19.0512, 72.8208],
    [19.0561, 72.8218],
    [19.0606, 72.8226],
    [19.0652, 72.8236]
  ],
  juhu: [
    [19.0885, 72.8266],
    [19.0935, 72.8262],
    [19.0985, 72.8259],
    [19.1035, 72.8257]
  ],
  worli: [
    [19.0062, 72.8152],
    [19.0104, 72.8151],
    [19.0146, 72.8156],
    [19.0188, 72.8163]
  ],
  // Closed loops: these become Turf.
  shivajiPark: [
    [19.0291, 72.8366],
    [19.0293, 72.8402],
    [19.025, 72.8405],
    [19.0247, 72.8363],
    [19.0291, 72.8366]
  ],
  ovalMaidan: [
    [18.9327, 72.8277],
    [18.9327, 72.8298],
    [18.9262, 72.83],
    [18.9262, 72.8279],
    [18.9327, 72.8277]
  ],
  joggersPark: [
    [19.0668, 72.8227],
    [19.067, 72.825],
    [19.0645, 72.8253],
    [19.0643, 72.823],
    [19.0668, 72.8227]
  ],
  fiveGardens: [
    [19.0287, 72.8478],
    [19.0289, 72.8504],
    [19.0264, 72.8506],
    [19.0262, 72.848],
    [19.0287, 72.8478]
  ]
} satisfies Record<string, LatLng[]>;

const metres = (a: LatLng, b: LatLng) => {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/** Out and back along a line, or laps of a loop, until `km`. */
const course = (path: readonly LatLng[], km: number): LatLng[] => {
  const loop = path[0]![0] === path.at(-1)![0] && path[0]![1] === path.at(-1)![1];
  // A loop is run in whole laps, so it ends where it began and closes.
  const leg = loop ? path.slice(1) : [...path.slice(1), ...[...path].reverse().slice(1)];
  const legMetres = leg.reduce(
    (sum, point, i) => sum + metres(i === 0 ? path[0]! : leg[i - 1]!, point),
    0
  );
  const repeats = Math.max(1, Math.round((km * 1000) / legMetres));
  return [path[0]!, ...Array.from({ length: repeats }, () => leg).flat()];
};

/** GPS points every 5 s along the course at about `pace` seconds per km. */
const trace = (path: LatLng[], paceSeconds: number, start: Date): Point[] => {
  const points: Point[] = [];
  let t = start.getTime();
  const jitter = () => (Math.random() - 0.5) * 0.00004;
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const seconds = (metres(a, b) / 1000) * paceSeconds * (0.96 + Math.random() * 0.08);
    const steps = Math.max(1, Math.round(seconds / 5));
    for (let s = 0; s < steps; s += 1) {
      const f = s / steps;
      points.push({
        latitude: a[0] + (b[0] - a[0]) * f + jitter(),
        longitude: a[1] + (b[1] - a[1]) * f + jitter(),
        recordedAt: new Date(t).toISOString(),
        accuracyMeters: 4 + Math.round(Math.random() * 5),
        altitudeMeters: 8 + Math.round(Math.random() * 6)
      });
      t += (seconds / steps) * 1000;
    }
  }
  const last = path.at(-1)!;
  points.push({
    latitude: last[0],
    longitude: last[1],
    recordedAt: new Date(t).toISOString(),
    accuracyMeters: 5,
    altitudeMeters: 10
  });
  return points;
};

// --- API helpers ----------------------------------------------------------
let client = 0;
const call = async (
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  token: string | undefined,
  payload?: object,
  headers: Record<string, string> = {}
) => {
  const response = await app.inject({
    method,
    url,
    remoteAddress: `198.18.0.${(client = (client % 250) + 1)}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(payload ? { payload } : {})
  });
  if (response.statusCode >= 400)
    throw new Error(`${method} ${url} → ${response.statusCode} ${response.body.slice(0, 200)}`);
  return response;
};

const upload = async (token: string, points: Point[]) => {
  const created = await call(
    'POST',
    '/v1/activities',
    token,
    { movementType: 'run' },
    {
      'idempotency-key': randomUUID()
    }
  );
  const id = (created.json() as { id: string }).id;
  const checksums: { sequence: number; checksum: string }[] = [];
  for (let sequence = 0; sequence * 500 < points.length; sequence += 1) {
    const chunk = { sequence, points: points.slice(sequence * 500, (sequence + 1) * 500) };
    const checksum = chunkHash(chunk);
    await call('PUT', `/v1/activities/${id}/chunks`, token, chunk, {
      'x-chunk-checksum': checksum
    });
    checksums.push({ sequence, checksum });
  }
  await call('POST', `/v1/activities/${id}/finalize`, token, {
    expectedChunkCount: checksums.length,
    checksum: createHash('sha256').update(activityFinalizeChecksumInput(checksums)).digest('hex')
  });
  return id;
};

const accountByUsername = async (username: string) =>
  (
    await db.query<{ id: string }>('SELECT id FROM accounts WHERE lower(username) = lower($1)', [
      username
    ])
  ).rows[0]?.id;

const demoRunner = async (username: string, displayName: string, homeArea: string) => {
  const existing = await accountByUsername(username);
  if (existing) return existing;
  const saved = existsSync(ACCOUNTS_FILE)
    ? (JSON.parse(readFileSync(ACCOUNTS_FILE, 'utf8')) as Record<string, unknown>)
    : {};
  const email = `${username.replace('_', '.')}@example.test`;
  const password = randomBytes(12).toString('base64url');
  const response = await call('POST', '/v1/auth/register', undefined, {
    email,
    password,
    dateOfBirth: '1997-05-14',
    username,
    homeArea,
    policyVersion: LEGAL_POLICY_VERSION
  });
  const token = (response.json() as { accessToken: string }).accessToken;
  await call('PUT', '/v1/profile', token, { displayName });
  writeFileSync(
    ACCOUNTS_FILE,
    JSON.stringify({ ...saved, [username]: { email, password } }, null, 2) + '\n'
  );
  return (await accountByUsername(username))!;
};

/** 06:15 Mumbai time, `daysAgo` days back. */
const morning = (daysAgo: number, minute = 15, hour = 6) => {
  const ist = new Date(Date.now() + 5.5 * 3_600_000);
  ist.setUTCDate(ist.getUTCDate() - daysAgo);
  ist.setUTCHours(hour, minute, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3_600_000);
};

type Plan = {
  route: keyof typeof routes;
  km: number;
  pace: number;
  daysAgo: number;
  hour?: number;
  /** A loop to claim: one lap, so the loop found is the whole block. */
  claim?: boolean;
};

const seedRuns = async (accountId: string, plans: Plan[]) => {
  const token = createAccessToken(accountId, SECRET);
  const ids: { id: string; claim: boolean }[] = [];
  for (const plan of plans) {
    const start = morning(plan.daysAgo, Math.floor(Math.random() * 40), plan.hour);
    if (start.getTime() > Date.now() - 3 * 3_600_000) continue;
    const id = await upload(
      token,
      trace(course(routes[plan.route], plan.claim ? 0 : plan.km), plan.pace, start)
    );
    ids.push({ id, claim: Boolean(plan.claim) });
  }
  return ids;
};

/** A friend request from `from`, accepted for the account when `accept`. */
const befriend = async (me: string, username: string, from: string, accept: boolean) => {
  const already = await db.query(
    `SELECT 1 FROM friendships WHERE (account_id = $1 AND friend_account_id = $2)
        OR (account_id = $2 AND friend_account_id = $1)`,
    [me, from]
  );
  if (already.rows.length > 0) return;
  await call('POST', '/v1/friends/requests', createAccessToken(from, SECRET), { username });
  if (!accept) return;
  const token = createAccessToken(me, SECRET);
  const pending = await call('GET', '/v1/friends/requests', token);
  const request = (pending.json() as { data: { id: string; accountId: string }[] }).data.find(
    (entry) => entry.accountId === from
  );
  if (request)
    await call('POST', `/v1/friends/requests/${request.id}/respond`, token, { accept: true });
};

// --- Main -----------------------------------------------------------------
const main = async () => {
  const username = process.argv[2];
  if (!username) throw new Error('Usage: seed-demo.ts <username> [runs|claims]');
  const me = await accountByUsername(username);
  if (!me) throw new Error(`No account @${username}`);

  if (phase === 'claims') {
    // After the worker has derived the runs: claim every loop run this month.
    const pending = existsSync(CLAIMS_FILE)
      ? (JSON.parse(readFileSync(CLAIMS_FILE, 'utf8')) as string[])
      : [];
    const loops = await db.query<{ id: string; account_id: string }>(
      `SELECT s.id, s.account_id FROM activity_submissions s
        WHERE s.id = ANY($1::uuid[]) AND s.status = 'derived'
          AND NOT EXISTS (SELECT 1 FROM territory_claims c WHERE c.activity_id = s.id)`,
      [pending]
    );
    for (const loop of loops.rows) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/territory/claims',
        headers: { authorization: `Bearer ${createAccessToken(loop.account_id, SECRET)}` },
        payload: { activityId: loop.id }
      });
      const body = response.json() as { claimed?: boolean; refusal?: string };
      console.log(`claim ${loop.id.slice(0, 8)} → ${body.claimed ? 'claimed' : body.refusal}`);
    }
    return;
  }

  if (phase === 'loops') {
    // One clean lap each this evening: laps run on top of each other cross
    // back and forth under GPS jitter, and the first "loop" found is a sliver.
    const kabir = (await accountByUsername('kabir_k'))!;
    const loops = [
      ...(await seedRuns(me, [
        { route: 'shivajiPark', km: 0, pace: 330, daysAgo: 1, hour: 18, claim: true }
      ])),
      ...(await seedRuns(kabir, [
        { route: 'joggersPark', km: 0, pace: 290, daysAgo: 1, hour: 18, claim: true }
      ]))
    ];
    writeFileSync(CLAIMS_FILE, JSON.stringify(loops.map((r) => r.id)) + '\n');
    console.log(`loops: ${loops.length}`);
    return;
  }

  const kabir = await demoRunner('kabir_k', 'Kabir Mehta', 'Bandra West');
  const riya = await demoRunner('riya_runs', 'Riya Desai', 'Dadar');

  const mine = await seedRuns(me, [
    { route: 'marineDrive', km: 7, pace: 345, daysAgo: 26 },
    { route: 'shivajiPark', km: 5, pace: 365, daysAgo: 24 },
    { route: 'bandra', km: 5.5, pace: 340, daysAgo: 21 },
    { route: 'juhu', km: 4, pace: 330, daysAgo: 18 },
    { route: 'marineDrive', km: 10, pace: 355, daysAgo: 16 },
    { route: 'worli', km: 6, pace: 335, daysAgo: 13 },
    { route: 'shivajiPark', km: 4, pace: 350, daysAgo: 10 },
    { route: 'marineDrive', km: 7, pace: 330, daysAgo: 8 },
    { route: 'bandra', km: 6, pace: 325, daysAgo: 5 },
    { route: 'juhu', km: 5, pace: 345, daysAgo: 3 },
    { route: 'shivajiPark', km: 3.5, pace: 340, daysAgo: 1, claim: true },
    { route: 'ovalMaidan', km: 3.5, pace: 335, daysAgo: 0, claim: true }
  ]);
  const kabirs = await seedRuns(kabir, [
    { route: 'bandra', km: 8, pace: 300, daysAgo: 20 },
    { route: 'juhu', km: 6, pace: 310, daysAgo: 12 },
    { route: 'bandra', km: 10, pace: 305, daysAgo: 6 },
    { route: 'joggersPark', km: 4, pace: 295, daysAgo: 1, claim: true }
  ]);
  const riyas = await seedRuns(riya, [
    { route: 'worli', km: 5, pace: 380, daysAgo: 15 },
    { route: 'shivajiPark', km: 4, pace: 375, daysAgo: 9 },
    { route: 'fiveGardens', km: 3, pace: 370, daysAgo: 1, claim: true }
  ]);
  // The loop runs, for the claims phase once the worker has derived them.
  writeFileSync(
    CLAIMS_FILE,
    JSON.stringify([...mine, ...kabirs, ...riyas].filter((r) => r.claim).map((r) => r.id)) + '\n'
  );

  // Kabir is already a friend; Riya's request is left for the app. SEED_FRIENDS
  // names more existing demo runners to befriend (comma-separated usernames).
  const extra = (process.env.SEED_FRIENDS ?? '').split(',').filter(Boolean);
  await befriend(me, username, kabir, true);
  for (const name of extra) {
    const friend = await accountByUsername(name);
    if (friend) await befriend(me, username, friend, true);
    else console.log(`@${name}: no such account, skipped`);
  }
  await befriend(me, username, riya, false);
  console.log(
    `runs: @${username} ${mine.length}, @kabir_k ${kabirs.length}, @riya_runs ${riyas.length}`
  );
};

main()
  .then(async () => {
    await app.close();
    await db.end();
  })
  .catch(async (error) => {
    console.error(error);
    await app.close();
    await db.end();
    process.exitCode = 1;
  });
