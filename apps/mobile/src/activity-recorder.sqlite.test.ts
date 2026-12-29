import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { computeRunMetrics } from '@runsphere/domain';
import {
  ACTIVITY_RECORDER_SCHEMA_VERSION,
  activityRecorderSchema,
  createActivityRecorder,
  LIVE_SAMPLE_PAGE_SIZE,
  type LocationSample,
  type RecorderDatabase
} from './activity-recorder-core';
import { liveDurationSeconds, runClockSeconds } from './screens/live-activity-model';
import { metricsPointsFromSamples } from './screens/run-metrics-preview-model';

/**
 * The recorder on a real SQLite database, replaying a run the way a phone
 * delivers it. Found B34–B37, which the hand-written database double in
 * `activity-recorder.test.ts` could not: every call here yields first, as
 * expo-sqlite's native queue does, so unqueued saves interleave as on a phone.
 */
const sqliteRecorder = (sqlite = new DatabaseSync(':memory:')) => {
  const values = (params: unknown[]) =>
    params.map((value) => (value === undefined ? null : value)) as never[];
  const database: RecorderDatabase = {
    async execAsync(sql) {
      await Promise.resolve();
      sqlite.exec(sql);
    },
    async runAsync(sql, ...params) {
      await Promise.resolve();
      return { changes: Number(sqlite.prepare(sql).run(...values(params)).changes) };
    },
    async getFirstAsync(sql, ...params) {
      await Promise.resolve();
      return (sqlite.prepare(sql).get(...values(params)) as never) ?? null;
    },
    async getAllAsync(sql, ...params) {
      await Promise.resolve();
      return sqlite.prepare(sql).all(...values(params)) as never;
    }
  };
  return { sqlite, recorder: createActivityRecorder(database) };
};

const T0 = Date.parse('2026-11-29T01:00:00Z');
const at = (second: number) => new Date(T0 + second * 1_000).toISOString();
const ID = 'run-1';
const ACCOUNT = 'account-1';

/** About 3 m/s along a gentle curve; synthetic, nowhere in particular. */
const fix = (second: number, accuracy = 8, northOffset = 0): LocationSample => ({
  recordedAt: at(second),
  latitude: 10 + (second * 3 * Math.cos(second / 900)) / 111_195 + northOffset,
  longitude: 20 + (second * 3 * Math.sin(second / 900)) / 109_500,
  accuracy,
  altitude: 10
});

const PAUSE_AT = 1_400;
const RESUME_AT = 1_520;
const FINISH_AT = 1_800;
/** Where the screen is locked and Android hands points over six at a time. */
const LOCKED = [600, 900] as const;
/** GPS fix time lags the phone's clock a little. */
const GPS_LAG = 0.7;

/** Every point the phone would deliver, with the second it arrives. */
const deliveries = (): { arrives: number; samples: LocationSample[] }[] => {
  const out: { arrives: number; samples: LocationSample[] }[] = [];
  let batch: LocationSample[] = [];
  let jitter = 0;
  for (let second = 1; second < FINISH_AT; second += 4 + (jitter = (jitter + 0.37) % 2)) {
    const t = Math.round(second * 10) / 10;
    if (t >= 1_100 && t < 1_180) continue; // a tunnel: no fix for 80 s
    if (t >= PAUSE_AT && t < RESUME_AT + 3) continue; // paused: the stream is stopped
    const sample = fix(
      t,
      t >= 900 && t < 930 ? 70 : 8, // weak GPS between buildings
      Math.abs(t - 1_250) < 2.5 ? 0.008 : 0 // one spike, nearly 1 km off
    );
    if (t >= LOCKED[0] && t < LOCKED[1]) {
      batch.push(sample);
      if (batch.length === 6) {
        out.push({ arrives: t + GPS_LAG, samples: batch });
        batch = [];
      }
      continue;
    }
    if (batch.length) {
      out.push({ arrives: t, samples: batch });
      batch = [];
    }
    out.push({ arrives: t + GPS_LAG, samples: [sample] });
    // The same fix twice, as a foreground watcher can call back.
    if (Math.abs(t - 1_600) < 3) out.push({ arrives: t + GPS_LAG + 0.2, samples: [sample] });
  }
  return out;
};

const replay = async () => {
  const { recorder } = sqliteRecorder();
  await recorder.initialize();
  await recorder.create({
    id: ID,
    accountId: ACCOUNT,
    movementType: 'run',
    state: 'active',
    startedAt: at(0),
    updatedAt: at(0),
    lastHeartbeatAt: at(0)
  });
  const queue = deliveries();
  const clock: { second: number; shown: number; state: string }[] = [];
  for (let now = 1; now <= FINISH_AT; now += 1) {
    if (now === PAUSE_AT) await recorder.transition(ID, ACCOUNT, 'active', 'paused', at(now));
    if (now === RESUME_AT) await recorder.transition(ID, ACCOUNT, 'paused', 'resumed', at(now));
    const saving: Promise<boolean>[] = [];
    // Each point of a batch goes to the listener without waiting for the last.
    while (queue[0] && queue[0].arrives <= now)
      for (const sample of queue.shift()!.samples)
        saving.push(recorder.appendSample(ID, ACCOUNT, sample));
    await Promise.all(saving);
    const session = (await recorder.get(ID, ACCOUNT))!;
    const samples = await recorder.liveSamples(ID, ACCOUNT);
    clock.push({
      second: now,
      shown: Math.floor(runClockSeconds({ session, samples, now: T0 + now * 1_000 })),
      state: session.state
    });
  }
  await recorder.transition(ID, ACCOUNT, 'active', 'finishing', at(FINISH_AT));
  return { recorder, clock };
};

describe('a run replayed on a real database', () => {
  it('reads the points after any one of them exactly as the whole route has them', async () => {
    // The live screen adds these to what it already shows instead of rereading
    // the route on every fix.
    const { recorder } = await replay();
    const route = await recorder.liveSamples(ID, ACCOUNT);
    expect(route.length).toBeGreaterThan(2);
    for (const index of [0, Math.floor(route.length / 2), route.length - 1])
      await expect(
        recorder.liveSamplesAfter(ID, ACCOUNT, route[index]!.recordedAt)
      ).resolves.toEqual(route.slice(index + 1));
    await expect(recorder.liveSamplesAfter(ID, 'someone-else', at(0))).resolves.toEqual([]);
  });

  it('keeps the same totals the server credits', async () => {
    const { recorder } = await replay();
    const session = (await recorder.get(ID, ACCOUNT))!;
    const server = computeRunMetrics(metricsPointsFromSamples(await recorder.samples(ID, ACCOUNT)));
    expect(session.durationSeconds).toBeCloseTo(server.activeSeconds, 3);
    // Run metrics round to 0.1 m.
    expect(session.distanceMeters).toBeCloseTo(server.distanceMeters, 1);
  });

  it('shows a stopwatch: one second a second, never backwards, stopped while paused', async () => {
    const { recorder, clock } = await replay();
    for (let index = 1; index < clock.length; index += 1) {
      const step = clock[index]!.shown - clock[index - 1]!.shown;
      if (clock[index]!.second > PAUSE_AT && clock[index]!.second <= RESUME_AT)
        expect(step).toBe(0);
      else expect(step).toBe(1);
    }
    const session = (await recorder.get(ID, ACCOUNT))!;
    expect(session.activeSeconds).toBe(FINISH_AT - (RESUME_AT - PAUSE_AT));
    expect(session.activeSince).toBeUndefined();
  });

  it('stops the stopwatch at the last heartbeat for a run the app was closed in', async () => {
    const { recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    await recorder.heartbeat(ID, ACCOUNT, at(300));
    // Reopened half an hour later: that half hour wasn't running.
    const recovered = await recorder.recoverPaused(ACCOUNT, at(2_100));
    expect(recovered).toMatchObject({ state: 'paused', activeSeconds: 300 });
  });

  it('marks the first point after a pause for upload, so the server skips that step', async () => {
    const { recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    await recorder.appendSample(ID, ACCOUNT, fix(5));
    await recorder.appendSample(ID, ACCOUNT, fix(10));
    // Paused for 20 s, well inside the 60 s the server would otherwise bridge.
    await recorder.transition(ID, ACCOUNT, 'active', 'paused', at(11), 'manual');
    await recorder.transition(ID, ACCOUNT, 'paused', 'resumed', at(31));
    await recorder.appendSample(ID, ACCOUNT, fix(32));
    await recorder.appendSample(ID, ACCOUNT, fix(37));

    const samples = await recorder.samples(ID, ACCOUNT);

    expect(samples.map((sample) => sample.afterPause ?? false)).toEqual([
      false,
      false,
      true,
      false
    ]);
    const session = (await recorder.get(ID, ACCOUNT))!;
    // The upload and the screens read different lists; both must agree with the
    // recorder (a result screen once showed the paused step as distance).
    for (const list of [samples, await recorder.liveSamples(ID, ACCOUNT)]) {
      const metrics = computeRunMetrics(metricsPointsFromSamples(list));
      expect(metrics.distanceMeters).toBeCloseTo(session.distanceMeters, 0);
      expect(metrics.activeSeconds).toBeCloseTo(session.durationSeconds, 0);
    }
  });

  it('uploads a run recorded before schema 13 exactly as it did', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await recorder.initialize();
    sqlite
      .prepare(
        `INSERT INTO recorded_activities (id, account_id, movement_type, state, started_at, updated_at, last_heartbeat_at)
         VALUES (?, ?, 'run', 'completed-local', ?, ?, ?)`
      )
      .run(ID, ACCOUNT, at(0), at(60), at(60));
    sqlite
      .prepare(
        `INSERT INTO activity_location_samples (activity_id, recorded_at, latitude, longitude, accuracy, disposition)
         VALUES (?, ?, 10, 20, 8, 'resume-anchor')`
      )
      .run(ID, at(5));

    const [sample] = await recorder.samples(ID, ACCOUNT);

    expect(sample).not.toHaveProperty('afterPause');
    expect(sample).not.toHaveProperty('disposition');
  });

  it('adds the stopwatch to a schema 11 database, leaving a run in progress on counted time', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      activityRecorderSchema
        .replace(/,\s*-- The stopwatch[^\n]*\n\s*active_seconds[^\n]*\n\s*active_since TEXT/, '')
        .replace(/,\s*-- 1 on runs recorded from schema 13[^\n]*\n\s*upload_pause_marks[^\n]*/, '')
        .replace(/user_version = \d+/, 'user_version = 11')
    );
    sqlite
      .prepare(
        `INSERT INTO recorded_activities (id, account_id, movement_type, state, started_at, updated_at, duration_seconds, distance_meters, accepted_samples, last_heartbeat_at)
         VALUES (?, ?, 'run', 'active', ?, ?, 42, 120, 9, ?)`
      )
      .run(ID, ACCOUNT, at(0), at(60), at(60));
    const { recorder } = sqliteRecorder(sqlite);
    await recorder.initialize();
    const session = (await recorder.get(ID, ACCOUNT))!;
    expect(session).toMatchObject({ activeSeconds: 0, durationSeconds: 42 });
    expect(session.activeSince).toBeUndefined();
    const now = T0 + 61_000;
    expect(runClockSeconds({ session, samples: [], now })).toBe(
      liveDurationSeconds({ state: 'active', durationSeconds: 42, samples: [], now })
    );
    expect(Number(sqlite.prepare('PRAGMA user_version').get()!['user_version'])).toBe(
      ACTIVITY_RECORDER_SCHEMA_VERSION
    );
    expect(session.uploadsPauseMarks).toBe(false);
  });

  it('preserves upload boundaries across an upgrade and subsequent restarts', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      activityRecorderSchema.replace(/upload_chunk_size INTEGER NOT NULL DEFAULT 250,/, '')
    );
    sqlite
      .prepare(
        `INSERT INTO recorded_activities (id, account_id, movement_type, state, started_at, updated_at,
         last_heartbeat_at, remote_id) VALUES (?, ?, 'run', 'syncing', ?, ?, ?, 'partial')`
      )
      .run(ID, ACCOUNT, at(0), at(60), at(60));
    const { recorder } = sqliteRecorder(sqlite);
    await recorder.initialize();
    await recorder.create({
      id: 'new-run',
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'queued',
      startedAt: at(70),
      updatedAt: at(90),
      lastHeartbeatAt: at(90)
    });
    const reopened = sqliteRecorder(sqlite).recorder;
    await reopened.initialize();
    expect(await reopened.get(ID, ACCOUNT)).toMatchObject({
      remoteId: 'partial',
      uploadChunkSize: 250
    });
    expect(await reopened.get('new-run', ACCOUNT)).toMatchObject({ uploadChunkSize: 500 });
    expect((await reopened.list(ACCOUNT)).map((run) => run.uploadChunkSize).sort()).toEqual([
      250, 500
    ]);
    sqlite.close();
  });

  it('keeps a strap reading on each point, and none where there was none (ADR-0020 6b)', async () => {
    const { recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    await recorder.appendSample(ID, ACCOUNT, { ...fix(1), heartRateBpm: 151 });
    await recorder.appendSample(ID, ACCOUNT, fix(5));
    // Out of the contract's range, or not a whole number: kept as none.
    await recorder.appendSample(ID, ACCOUNT, { ...fix(9), heartRateBpm: 400 });
    await recorder.appendSample(ID, ACCOUNT, { ...fix(13), heartRateBpm: 150.5 });
    const saved = await recorder.samples(ID, ACCOUNT);
    expect(saved.map((sample) => sample.heartRateBpm)).toEqual([151, null, null, null]);
  });

  it('adds the strap column to a schema 12 database without touching its points', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      activityRecorderSchema.replace(
        /,\s*-- A strap's reading[^\n]*\n\s*heart_rate_bpm INTEGER/,
        ''
      )
    );
    sqlite
      .prepare(
        `INSERT INTO recorded_activities (id, account_id, movement_type, state, started_at, updated_at, duration_seconds, distance_meters, accepted_samples, last_heartbeat_at)
         VALUES (?, ?, 'run', 'queued', ?, ?, 0, 0, 0, ?)`
      )
      .run(ID, ACCOUNT, at(0), at(60), at(60));
    sqlite
      .prepare(
        `INSERT INTO activity_location_samples (activity_id, recorded_at, latitude, longitude, accuracy, altitude)
         VALUES (?, ?, 10, 20, 8, 10)`
      )
      .run(ID, at(1));
    const { recorder } = sqliteRecorder(sqlite);
    await recorder.initialize();
    // A second start finds the column already there.
    await recorder.initialize();
    expect((await recorder.samples(ID, ACCOUNT))[0]).toMatchObject({ heartRateBpm: null });
    // Upgraded to 13 (the pause marks) on the way; the strap column has no version.
    expect(Number(sqlite.prepare('PRAGMA user_version').get()!['user_version'])).toBe(13);
  });

  it('keeps the mock-location mark on a flagged point only (B100)', async () => {
    const { recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    await recorder.appendSample(ID, ACCOUNT, fix(1));
    await recorder.appendSample(ID, ACCOUNT, { ...fix(5), mocked: true });
    const saved = await recorder.samples(ID, ACCOUNT);
    expect(saved[0]).not.toHaveProperty('mocked');
    expect(saved[1]).toMatchObject({ mocked: true });
  });

  it('adds the mock-location column to a database from before it, keeping its points', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      activityRecorderSchema.replace(/,\s*-- 1 when Android marked[^\n]*\n\s*mocked INTEGER/, '')
    );
    sqlite
      .prepare(
        `INSERT INTO recorded_activities (id, account_id, movement_type, state, started_at, updated_at, duration_seconds, distance_meters, accepted_samples, last_heartbeat_at)
         VALUES (?, ?, 'run', 'queued', ?, ?, 0, 0, 0, ?)`
      )
      .run(ID, ACCOUNT, at(0), at(60), at(60));
    sqlite
      .prepare(
        `INSERT INTO activity_location_samples (activity_id, recorded_at, latitude, longitude, accuracy, altitude)
         VALUES (?, ?, 10, 20, 8, 10)`
      )
      .run(ID, at(1));
    const columns = () =>
      sqlite
        .prepare('PRAGMA table_info(activity_location_samples)')
        .all()
        .map((column) => column['name']);
    expect(columns()).not.toContain('mocked');
    const { recorder } = sqliteRecorder(sqlite);
    await recorder.initialize();
    await recorder.initialize();
    expect(columns()).toContain('mocked');
    const [point] = await recorder.samples(ID, ACCOUNT);
    expect(point).toMatchObject({ latitude: 10, longitude: 20 });
    expect(point).not.toHaveProperty('mocked');
  });
});

describe('discarding a run', () => {
  const recordShortRun = async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    for (let second = 1; second <= 60; second += 5)
      await recorder.appendSample(ID, ACCOUNT, fix(second));
    await recorder.transition(ID, ACCOUNT, 'active', 'finishing', at(61));
    await recorder.transition(ID, ACCOUNT, 'finishing', 'completed-local', at(62));
    return { sqlite, recorder };
  };
  const pointsLeft = (sqlite: DatabaseSync) =>
    Number(sqlite.prepare('SELECT count(*) AS n FROM activity_location_samples').get()!['n']);

  it('erases the run and every GPS point it recorded', async () => {
    const { sqlite, recorder } = await recordShortRun();
    expect(pointsLeft(sqlite)).toBeGreaterThan(0);

    await expect(
      recorder.transition(ID, ACCOUNT, 'completed-local', 'discarded', at(70))
    ).resolves.toBe(true);

    expect(pointsLeft(sqlite)).toBe(0);
    expect(await recorder.get(ID, ACCOUNT)).toBeUndefined();
  });

  it('erases the points an older build kept for a discarded run', async () => {
    const { sqlite, recorder } = await recordShortRun();
    // How an older build left it: discarded, with its points still there.
    sqlite.prepare("UPDATE recorded_activities SET state = 'discarded'").run();

    await recorder.initialize();

    expect(pointsLeft(sqlite)).toBe(0);
    expect(
      Number(sqlite.prepare('SELECT count(*) AS n FROM recorded_activities').get()!['n'])
    ).toBe(0);
  });
});

describe('recovering a locally completed run', () => {
  it('selects the newest completed result without deleting other pending results', async () => {
    const { recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: 'run-earlier',
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'completed-local',
      startedAt: at(0),
      updatedAt: at(10),
      completedAt: at(10),
      lastHeartbeatAt: at(10)
    });
    await recorder.create({
      id: 'run-later',
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'completed-local',
      startedAt: at(20),
      updatedAt: at(30),
      completedAt: at(30),
      lastHeartbeatAt: at(30)
    });

    await expect(recorder.recoverPaused(ACCOUNT, at(60))).resolves.toMatchObject({
      id: 'run-later'
    });
    expect((await recorder.list(ACCOUNT)).map(({ id }) => id)).toEqual([
      'run-later',
      'run-earlier'
    ]);
  });
});

describe('a GPS fix that lands as the run is paused (B67)', () => {
  it('is not added to a run paused while it was being written', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    await recorder.appendSample(ID, ACCOUNT, fix(1));
    await recorder.appendSample(ID, ACCOUNT, fix(6, 8, 15));
    const before = await recorder.get(ID, ACCOUNT);

    // Started while active; the pause commits before its writes do.
    const late = recorder.appendSample(ID, ACCOUNT, fix(11, 8, 30));
    await recorder.transition(ID, ACCOUNT, 'active', 'paused', at(10));

    await expect(late).resolves.toBe(false);
    expect(await recorder.get(ID, ACCOUNT)).toMatchObject({
      state: 'paused',
      distanceMeters: before!.distanceMeters,
      durationSeconds: before!.durationSeconds
    });
    expect(
      Number(sqlite.prepare('SELECT count(*) AS n FROM activity_location_samples').get()!['n'])
    ).toBe(2);
  });
});

describe('bounded committed live pages', () => {
  it('reads account-owned ordered pages without exposing an append that rolls back', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await recorder.initialize();
    await recorder.create({
      id: ID,
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(0),
      updatedAt: at(0),
      lastHeartbeatAt: at(0)
    });
    for (let second = 0; second < LIVE_SAMPLE_PAGE_SIZE + 3; second += 1)
      sqlite
        .prepare(
          `INSERT INTO activity_location_samples (activity_id, recorded_at, latitude, longitude,
           accuracy, altitude, disposition, segment_break) VALUES (?, ?, 10, 20, 8, 10, 'usable', 0)`
        )
        .run(ID, at(second));

    const first = await recorder.liveSamplePage(ID, ACCOUNT);
    const second = await recorder.liveSamplePage(ID, ACCOUNT, first.at(-1)!.recordedAt);
    expect(first).toHaveLength(LIVE_SAMPLE_PAGE_SIZE);
    expect(second).toHaveLength(3);
    expect(await recorder.liveSamplePage(ID, 'other-account')).toEqual([]);
    const plan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT sample.recorded_at FROM activity_location_samples sample
         WHERE sample.activity_id = ? AND sample.recorded_at > ?
           AND EXISTS (
             SELECT 1 FROM recorded_activities activity
             WHERE activity.id = sample.activity_id AND activity.account_id = ?
           )
         ORDER BY sample.recorded_at ASC LIMIT ?`
      )
      .all(ID, first.at(-1)!.recordedAt, ACCOUNT, LIVE_SAMPLE_PAGE_SIZE) as { detail: string }[];
    expect(plan.map(({ detail }) => detail).join('\n')).toMatch(
      /activity_samples_by_activity.*activity_id=\? AND recorded_at>\?/i
    );

    const late = recorder.appendSample(ID, ACCOUNT, fix(500));
    await recorder.transition(ID, ACCOUNT, 'active', 'paused', at(499));
    await expect(late).resolves.toBe(false);
    const final = await recorder.liveSamplePage(ID, ACCOUNT, second.at(-1)!.recordedAt);
    expect(final).toEqual([]);
  });
});
