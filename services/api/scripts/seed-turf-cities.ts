/**
 * Demo Turf across Mumbai, Bangalore and Delhi. By default five demo runners a
 * city with one loop each, so 15 claims; SEED_PER_CITY and SEED_LOOPS (1-3)
 * raise that to 35 runners and about 100 claims. Every run goes through the real API
 * in-process (create → chunks → finalize); the deployed worker validates them,
 * and the `claims` phase claims each derived loop through the real route.
 *
 *   NODE_ENV=test DATABASE_URL=... npx tsx scripts/seed-turf-cities.ts runs
 *   (wait for the worker to derive them)
 *   NODE_ENV=test DATABASE_URL=... npx tsx scripts/seed-turf-cities.ts claims
 *
 * Demo accounts use `turfdemo.<username>@example.test`, so they can be found
 * (and removed before public launch) by email. A loop that would touch any
 * live claim already on the map is skipped, so no real tester loses ground.
 * Passwords go to `scripts/.seed-demo-turf-cities.json` (gitignored), never printed.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { activityFinalizeChecksumInput } from '@runsphere/contracts';
import { createDatabase } from '@runsphere/db';
import { isHomeArea, LEGAL_POLICY_VERSION } from '@runsphere/domain';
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
const phase = process.argv[2] ?? 'runs';
const ACCOUNTS_FILE = new URL('./.seed-demo-turf-cities.json', import.meta.url);
const RUNS_FILE = new URL('./.seed-demo-turf-cities-runs.json', import.meta.url);
const EMAIL = (username: string) => `turfdemo.${username}@example.test`;

type Runner = [username: string, displayName: string, homeArea: string, anchor: LatLng];
const mumbai: Runner[] = [
  // Where the Turf map opens before it knows where you are.
  ['zoya_d', 'Zoya Dalvi', 'Dadar', [19.027, 72.8384]],
  ['aarav_m', 'Aarav Malhotra', 'Colaba', [18.9067, 72.8147]],
  ['isha_rao', 'Isha Rao', 'Marine Drive', [18.9566, 72.805]],
  ['vihaan_k', 'Vihaan Kapoor', 'Lower Parel', [18.9826, 72.8196]],
  ['ananya_s', 'Ananya Shetty', 'Worli', [19.013, 72.819]],
  ['rohan_p', 'Rohan Patil', 'Matunga', [19.027, 72.855]],
  ['meera_j', 'Meera Joshi', 'Sion', [19.042, 72.863]],
  ['dev_bkc', 'Dev Shah', 'Bandra East', [19.066, 72.868]],
  ['tara_runs', 'Tara Fernandes', 'Andheri West', [19.142, 72.829]],
  ['kunal_powai', 'Kunal Iyer', 'Powai', [19.118, 72.911]],
  ['sana_q', 'Sana Qureshi', 'Goregaon', [19.155, 72.87]],
  ['arjun_b', 'Arjun Bhatt', 'Borivali', [19.228, 72.86]],
  ['nisha_c', 'Nisha Chavan', 'Chembur', [19.062, 72.9]]
];
const bangalore: Runner[] = [
  ['karthik_r', 'Karthik Reddy', 'Cubbon Park', [12.9763, 77.5929]],
  ['divya_n', 'Divya Nair', 'Lalbagh', [12.9507, 77.5848]],
  ['rahul_ulsoor', 'Rahul Menon', 'Ulsoor', [12.979, 77.624]],
  ['priya_blr', 'Priya Gowda', 'Indiranagar', [12.9719, 77.6412]],
  ['aditya_k', 'Aditya Kumar', 'Koramangala', [12.9352, 77.6245]],
  ['sneha_hsr', 'Sneha Pillai', 'HSR Layout', [12.9116, 77.6474]],
  ['varun_jp', 'Varun Hegde', 'JP Nagar', [12.9063, 77.5857]],
  ['lakshmi_r', 'Lakshmi Rao', 'Jayanagar', [12.925, 77.5938]],
  ['nikhil_m', 'Nikhil Murthy', 'Malleshwaram', [13.0035, 77.571]],
  ['pooja_h', 'Pooja Shenoy', 'Hebbal', [13.0358, 77.597]],
  ['siddharth_w', 'Siddharth Das', 'Whitefield', [12.9698, 77.75]]
];
const delhi: Runner[] = [
  ['kabir_dlh', 'Kabir Sethi', 'Lodhi Colony', [28.5933, 77.2197]],
  ['aisha_g', 'Aisha Gupta', 'India Gate', [28.6129, 77.2295]],
  ['yash_n', 'Yash Narula', 'Chanakyapuri', [28.5815, 77.188]],
  ['riddhi_hk', 'Riddhi Arora', 'Hauz Khas', [28.5494, 77.2001]],
  ['manav_cp', 'Manav Khanna', 'Connaught Place', [28.6315, 77.2167]],
  ['tanvi_r', 'Tanvi Bansal', 'Rajouri Garden', [28.6415, 77.1209]],
  ['harsh_d', 'Harsh Yadav', 'Dwarka', [28.582, 77.059]],
  ['simran_k', 'Simran Kaur', 'Rohini', [28.736, 77.114]],
  ['ayaan_mv', 'Ayaan Mittal', 'Mayur Vihar', [28.608, 77.295]],
  ['neha_gk', 'Neha Chopra', 'Greater Kailash', [28.548, 77.238]],
  ['rishi_s', 'Rishi Saxena', 'Saket', [28.5245, 77.2066]]
];
const perCity = Number(process.env.SEED_PER_CITY ?? 5);
const loopsEach = Number(process.env.SEED_LOOPS ?? 1);
const runners = [mumbai, bangalore, delhi].flatMap((city) => city.slice(0, perCity));

const metres = (a: LatLng, b: LatLng) => {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/** An irregular closed loop of 7–9 corners, 170–280 m from its centre. */
const loopAround = (centre: LatLng): LatLng[] => {
  const corners = 7 + Math.floor(Math.random() * 3);
  const radius = 170 + Math.random() * 110;
  const turn = Math.random() * Math.PI * 2;
  const perLng = 111_320 * Math.cos((centre[0] * Math.PI) / 180);
  const ring: LatLng[] = Array.from({ length: corners }, (_, i) => {
    const angle = turn + (i / corners) * Math.PI * 2;
    const r = radius * (0.8 + Math.random() * 0.35);
    return [
      centre[0] + (r * Math.sin(angle)) / 111_320,
      centre[1] + (r * Math.cos(angle)) / perLng
    ];
  });
  return [...ring, ring[0]!];
};

/** Three loop centres per runner, about 700 m apart so their own loops never touch. */
const centresFor = (anchor: LatLng): LatLng[] => [
  anchor,
  [anchor[0], anchor[1] + 0.0068],
  [anchor[0] + 0.0065, anchor[1] + 0.0034]
];

/** GPS points every 5 s round the loop at about `pace` seconds per km. */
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
    remoteAddress: `198.18.1.${(client = (client % 250) + 1)}`,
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
    { 'idempotency-key': randomUUID() }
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

/** A demo runner of ours, made if missing; never somebody else's account. */
const demoRunner = async (username: string, displayName: string, homeArea: string) => {
  const found = await db.query<{ id: string; email: string }>(
    'SELECT id, email FROM accounts WHERE lower(username) = lower($1)',
    [username]
  );
  if (found.rows[0]) return found.rows[0].email === EMAIL(username) ? found.rows[0].id : undefined;
  const saved = existsSync(ACCOUNTS_FILE)
    ? (JSON.parse(readFileSync(ACCOUNTS_FILE, 'utf8')) as Record<string, unknown>)
    : {};
  const password = randomBytes(12).toString('base64url');
  const response = await call('POST', '/v1/auth/register', undefined, {
    email: EMAIL(username),
    password,
    dateOfBirth: '1996-03-21',
    username,
    ...(isHomeArea(homeArea) ? { homeArea } : {}),
    policyVersion: LEGAL_POLICY_VERSION
  });
  const token = (response.json() as { accessToken: string }).accessToken;
  await call('PUT', '/v1/profile', token, { displayName });
  writeFileSync(
    ACCOUNTS_FILE,
    JSON.stringify({ ...saved, [username]: { email: EMAIL(username), password } }, null, 2) + '\n'
  );
  return (
    await db.query<{ id: string }>('SELECT id FROM accounts WHERE lower(username) = lower($1)', [
      username
    ])
  ).rows[0]!.id;
};

/** True when a live claim (anyone's) lies within 150 m of the loop. */
const groundTaken = async (loop: LatLng[]) => {
  const wkt = `POLYGON((${loop.map(([lat, lng]) => `${lng} ${lat}`).join(',')}))`;
  const hit = await db.query(
    `SELECT 1 FROM territory_claims
      WHERE released_at IS NULL
        AND ST_DWithin(boundary::geography, ST_GeomFromText($1, 4326)::geography, 150)
      LIMIT 1`,
    [wkt]
  );
  return hit.rows.length > 0;
};

/** A start time `daysAgo` days back in IST at `hour`, never within the last 3 h. */
const startAt = (daysAgo: number, hour: number) => {
  const ist = new Date(Date.now() + 5.5 * 3_600_000);
  ist.setUTCDate(ist.getUTCDate() - daysAgo);
  ist.setUTCHours(hour, Math.floor(Math.random() * 50), 0, 0);
  return new Date(ist.getTime() - 5.5 * 3_600_000);
};

const seedRuns = async () => {
  const runs: string[] = existsSync(RUNS_FILE)
    ? (JSON.parse(readFileSync(RUNS_FILE, 'utf8')) as string[])
    : [];
  for (const [username, displayName, homeArea, anchor] of runners) {
    const accountId = await demoRunner(username, displayName, homeArea).catch((error: Error) => {
      console.log(`@${username}: not registered (${error.message.slice(0, 80)})`);
      return undefined;
    });
    if (!accountId) {
      console.log(`@${username}: taken by another account, skipped`);
      continue;
    }
    const held = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM activity_submissions WHERE account_id = $1`,
      [accountId]
    );
    if (held.rows[0]!.n > 0) {
      console.log(`@${username}: already has runs, skipped`);
      continue;
    }
    const token = createAccessToken(accountId, SECRET);
    const pace = 290 + Math.floor(Math.random() * 110);
    let made = 0;
    for (const [i, centre] of centresFor(anchor).slice(0, loopsEach).entries()) {
      const loop = loopAround(centre);
      if (await groundTaken(loop)) continue;
      const start = startAt(i, [6, 7, 18][i]!);
      if (start.getTime() > Date.now() - 3 * 3_600_000) start.setTime(start.getTime() - 86_400_000);
      runs.push(await upload(token, trace(loop, pace, start)));
      made += 1;
    }
    writeFileSync(RUNS_FILE, JSON.stringify(runs) + '\n');
    console.log(`@${username}: ${made} loops`);
  }
  console.log(`runs uploaded: ${runs.length}`);
};

const claimRuns = async () => {
  const pending = existsSync(RUNS_FILE)
    ? (JSON.parse(readFileSync(RUNS_FILE, 'utf8')) as string[])
    : [];
  const status = await db.query<{ status: string; n: number }>(
    `SELECT status, count(*)::int AS n FROM activity_submissions WHERE id = ANY($1::uuid[]) GROUP BY status`,
    [pending]
  );
  console.log('runs:', status.rows.map((r) => `${r.status} ${r.n}`).join(', '));
  const loops = await db.query<{ id: string; account_id: string }>(
    `SELECT s.id, s.account_id FROM activity_submissions s
      WHERE s.id = ANY($1::uuid[]) AND s.status = 'derived'
        AND NOT EXISTS (SELECT 1 FROM territory_claims c WHERE c.activity_id = s.id)`,
    [pending]
  );
  const tally: Record<string, number> = {};
  for (const loop of loops.rows) {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/territory/claims',
      headers: { authorization: `Bearer ${createAccessToken(loop.account_id, SECRET)}` },
      payload: { activityId: loop.id }
    });
    const body = response.json() as { claimed?: boolean; refusal?: string; message?: string };
    const outcome = body.claimed
      ? 'claimed'
      : (body.refusal ?? `${response.statusCode} ${body.message ?? ''}`);
    tally[outcome] = (tally[outcome] ?? 0) + 1;
  }
  console.log('claims:', JSON.stringify(tally));
};

(phase === 'claims' ? claimRuns() : seedRuns())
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
