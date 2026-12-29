import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeRunMetrics } from '@runsphere/domain';
import {
  activityRecorderSchema,
  createActivityRecorder,
  LIVE_SAMPLE_PAGE_SIZE,
  type LocationSample,
  type RecorderDatabase
} from './activity-recorder-core';
import { liveDurationSeconds, runClockSeconds } from './screens/live-activity-model';
import { metricsPointsFromSamples } from './screens/run-metrics-preview-model';
import { createActivitySyncCoordinator, samplesToChunks } from './activity-sync';
import { aggregateChecksum } from './api-client';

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

  it('adds the stopwatch to a schema 11 database, leaving a run in progress on counted time', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(
      activityRecorderSchema
        .replace(/,\s*-- The stopwatch[^\n]*\n\s*active_seconds[^\n]*\n\s*active_since TEXT/, '')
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
    expect(Number(sqlite.prepare('PRAGMA user_version').get()!['user_version'])).toBe(12);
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
    expect(Number(sqlite.prepare('PRAGMA user_version').get()!['user_version'])).toBe(12);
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

describe('pauses in uploads and metrics (B38)', () => {
  type Recorder = ReturnType<typeof sqliteRecorder>['recorder'];
  const start = async (recorder: Recorder) => {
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
  };
  const pause = (recorder: Recorder, second: number) =>
    recorder.transition(ID, ACCOUNT, 'active', 'paused', at(second));
  const resume = (recorder: Recorder, second: number) =>
    recorder.transition(ID, ACCOUNT, 'paused', 'resumed', at(second));
  const save = async (recorder: Recorder, ...fixes: LocationSample[]) => {
    for (const sample of fixes) expect(await recorder.appendSample(ID, ACCOUNT, sample)).toBe(true);
  };
  /** The chunks as the sync coordinator builds them. */
  const chunksOf = async (recorder: Recorder) => {
    const session = (await recorder.get(ID, ACCOUNT))!;
    return samplesToChunks(
      await recorder.samples(ID, ACCOUNT),
      session.uploadsAltitude === true,
      session.uploadChunkSize
    );
  };
  const uploadedPoints = async (recorder: Recorder) =>
    (await chunksOf(recorder)).flatMap((chunk) => chunk.points);
  const marked = (points: readonly { recordedAt: string; afterPause?: boolean }[]) =>
    points.filter((point) => point.afterPause).map((point) => point.recordedAt);
  /** The phone's totals, its preview and the uploaded points must all agree. */
  const expectActive = async (recorder: Recorder, seconds: number) => {
    const session = (await recorder.get(ID, ACCOUNT))!;
    const uploaded = computeRunMetrics(await uploadedPoints(recorder));
    const local = computeRunMetrics(metricsPointsFromSamples(await recorder.samples(ID, ACCOUNT)));
    expect(session.durationSeconds).toBe(seconds);
    expect(uploaded.activeSeconds).toBe(seconds);
    expect(local).toEqual(uploaded);
    expect(uploaded.distanceMeters).toBeCloseTo(session.distanceMeters, 1);
  };

  it.each([5, 30, 60, 61])('leaves a %i s pause out of the time', async (length) => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    await save(recorder, fix(1), fix(6));
    await pause(recorder, 6);
    await resume(recorder, 6 + length);
    await save(recorder, fix(6 + length), fix(11 + length));
    expect(marked(await uploadedPoints(recorder))).toEqual([at(6 + length)]);
    await expectActive(recorder, 10);
    sqlite.close();
  });

  it('marks the first point after a run recovered on restart is resumed', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    await save(recorder, fix(1), fix(6));
    const reopened = sqliteRecorder(sqlite).recorder;
    await reopened.initialize();
    await reopened.recoverPaused(ACCOUNT, at(20));
    await resume(reopened, 30);
    await save(reopened, fix(36), fix(41));
    expect(marked(await uploadedPoints(reopened))).toEqual([at(36)]);
    await expectActive(reopened, 10);
    sqlite.close();
  });

  it('marks a point far from the pause instead of calling it a GPS spike', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    await save(recorder, fix(1), fix(6));
    await pause(recorder, 6);
    await resume(recorder, 36);
    // About 1 km away after 30 s: travelled while paused.
    await save(recorder, fix(36, 8, 0.009), fix(41, 8, 0.009));
    expect((await recorder.liveSamples(ID, ACCOUNT)).map((s) => s.disposition)).toEqual([
      'usable',
      'usable',
      'resume-anchor',
      'usable'
    ]);
    expect(marked(await uploadedPoints(recorder))).toEqual([at(36)]);
    await expectActive(recorder, 10);
    sqlite.close();
  });

  it('counts nothing across a pause that ends on weak GPS', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    await save(recorder, fix(1), fix(6));
    await pause(recorder, 6);
    await resume(recorder, 16);
    // Too poor to keep, so the run is still waiting for its first point.
    await expect(recorder.appendSample(ID, ACCOUNT, fix(16, 150))).resolves.toBe(false);
    expect((await recorder.get(ID, ACCOUNT))!.state).toBe('resumed');
    await save(recorder, fix(18, 70), fix(20), fix(25));
    expect((await recorder.liveSamples(ID, ACCOUNT)).map((s) => s.disposition)).toEqual([
      'usable',
      'usable',
      'weak-accuracy',
      'gap-anchor',
      'usable'
    ]);
    // Neither step touching a weak point counts, so it needs no marker.
    expect(marked(await uploadedPoints(recorder))).toEqual([]);
    await expectActive(recorder, 10);
    sqlite.close();
  });

  it('keeps the marker on the first point of the next chunk', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    for (let second = 1; second <= 500; second += 1) await save(recorder, fix(second));
    await pause(recorder, 500);
    await resume(recorder, 530);
    await save(recorder, fix(530), fix(535));
    const chunks = await chunksOf(recorder);
    expect(chunks.map((chunk) => chunk.points.length)).toEqual([500, 2]);
    expect(marked(chunks[0]!.points)).toEqual([]);
    expect(chunks[1]!.points[0]).toMatchObject({ recordedAt: at(530), afterPause: true });
    await expectActive(recorder, 504);
    sqlite.close();
  });

  it('uploads the rest of an older run unchanged after the upgrade and restarts', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    // As the previous build left it: no column, 250-point chunks, mid-upload.
    sqlite.exec('ALTER TABLE recorded_activities DROP COLUMN upload_after_pause');
    sqlite.exec('UPDATE recorded_activities SET upload_chunk_size = 250');
    const insert = sqlite.prepare(
      `INSERT INTO activity_location_samples (activity_id, recorded_at, latitude, longitude,
         accuracy, altitude, disposition, segment_break) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const fixes = Array.from({ length: 252 }, (_, index) => fix(index < 250 ? index : index + 30));
    fixes.forEach((sample, index) => {
      const resumed = index === 250;
      insert.run(
        ID,
        sample.recordedAt,
        sample.latitude,
        sample.longitude,
        sample.accuracy,
        sample.altitude,
        resumed ? 'resume-anchor' : 'usable',
        resumed ? 1 : 0
      );
    });
    sqlite.exec(
      "UPDATE recorded_activities SET state = 'syncing', remote_id = 'remote', remote_status = 'received'"
    );
    // Written out here, so it pins the bytes the previous build sent.
    const previous = [fixes.slice(0, 250), fixes.slice(250)].map((group, sequence) => ({
      sequence,
      points: group.map((sample) => ({
        latitude: sample.latitude,
        longitude: sample.longitude,
        recordedAt: sample.recordedAt,
        accuracyMeters: sample.accuracy!,
        altitudeMeters: sample.altitude!
      }))
    }));

    await sqliteRecorder(sqlite).recorder.initialize();
    const reopened = sqliteRecorder(sqlite).recorder;
    await reopened.initialize();
    expect(await reopened.get(ID, ACCOUNT)).toMatchObject({ uploadsAfterPause: false });
    const chunks = await chunksOf(reopened);
    expect(JSON.stringify(chunks)).toBe(JSON.stringify(previous));
    expect(aggregateChecksum(chunks)).toBe(aggregateChecksum(previous));

    const api = {
      recoverActivitySync: vi.fn().mockResolvedValue({ status: 'received', missingSequences: [1] }),
      uploadActivityChunk: vi.fn().mockResolvedValue(undefined),
      finalizeActivity: vi.fn().mockResolvedValue({ status: 'validating' })
    };
    await createActivitySyncCoordinator(api as never, reopened).syncPending(ACCOUNT);
    expect(api.uploadActivityChunk.mock.calls).toEqual([['remote', previous[1], ACCOUNT]]);
    expect(api.finalizeActivity).toHaveBeenCalledWith('remote', previous, ACCOUNT);

    // A run started after the upgrade does mark its pauses.
    await reopened.create({
      id: 'new-run',
      accountId: ACCOUNT,
      movementType: 'run',
      state: 'active',
      startedAt: at(400),
      updatedAt: at(400),
      lastHeartbeatAt: at(400)
    });
    await reopened.initialize();
    expect(await reopened.get('new-run', ACCOUNT)).toMatchObject({ uploadsAfterPause: true });
    expect(await reopened.get(ID, ACCOUNT)).toMatchObject({ uploadsAfterPause: false });
    sqlite.close();
  });

  it.each([
    [1, 10],
    [0, 40]
  ])('keeps the saved splits in step with the upload (marker %i)', async (flag, seconds) => {
    const { sqlite, recorder } = sqliteRecorder();
    await start(recorder);
    await save(recorder, fix(1), fix(6));
    await pause(recorder, 6);
    await resume(recorder, 36);
    await save(recorder, fix(36), fix(41));
    sqlite.prepare('UPDATE recorded_activities SET upload_after_pause = ?').run(flag);
    const uploaded = computeRunMetrics(await uploadedPoints(recorder));
    expect(uploaded.activeSeconds).toBe(seconds);
    sqlite
      .prepare(
        `UPDATE recorded_activities SET state = 'processed', remote_id = 'remote',
         remote_status = 'derived', completed_at = ?`
      )
      .run(at(41));
    const now = vi.spyOn(Date, 'now').mockReturnValue(T0 + 31 * 86_400_000);
    await recorder.purgeExpiredSamples();
    now.mockRestore();
    expect(await recorder.samples(ID, ACCOUNT)).toEqual([]);
    expect(await recorder.deviceMetrics(ID, ACCOUNT)).toEqual(uploaded);
    sqlite.close();
  });
});

describe('removing recorded points', () => {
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
      await recorder.appendSample(ID, ACCOUNT, { ...fix(second), heartRateBpm: 140 + second });
    await recorder.transition(ID, ACCOUNT, 'active', 'finishing', at(61));
    await recorder.transition(ID, ACCOUNT, 'finishing', 'completed-local', at(62));
    return { sqlite, recorder };
  };
  const pointsLeft = (sqlite: DatabaseSync) =>
    Number(sqlite.prepare('SELECT count(*) AS n FROM activity_location_samples').get()!['n']);

  const day = 86_400_000;
  const expiry = Date.parse(at(62)) + 30 * day;
  afterEach(() => vi.restoreAllMocks());

  it('upgrades an old phone, removing expired points but keeping the run and its splits', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(expiry + 20 * day);
    const { sqlite, recorder } = await recordShortRun();
    // Simulate the data left by the previous build. A recent sync must not restart the clock.
    sqlite.exec('ALTER TABLE recorded_activities DROP COLUMN device_metrics');
    sqlite
      .prepare(
        "UPDATE recorded_activities SET state = 'processed', remote_id = 'remote', remote_status = 'derived', updated_at = ?"
      )
      .run(new Date(Date.now()).toISOString());
    const summary = await recorder.get(ID, ACCOUNT);
    const points = await recorder.samples(ID, ACCOUNT);
    const expected = computeRunMetrics(metricsPointsFromSamples(points));
    expect(points).toHaveLength(12);
    expect(expected.splits.length).toBeGreaterThan(0);
    const reopened = sqliteRecorder(sqlite).recorder;
    await reopened.initialize();
    await reopened.initialize();
    expect(pointsLeft(sqlite)).toBe(0);
    expect(await reopened.list(ACCOUNT)).toEqual([summary]);
    expect(await reopened.liveSamples(ID, ACCOUNT)).toEqual([]);
    const metrics = await reopened.deviceMetrics(ID, ACCOUNT);
    expect(metrics).toEqual({ ...expected, heartRate: { averageBpm: 169, maxBpm: 196 } });
    expect(JSON.stringify(metrics)).not.toMatch(/latitude|longitude|recordedAt|heartRateBpm/);
    expect(await reopened.deviceMetrics(ID, 'someone-else')).toBeUndefined();
    await reopened.remove(ID, ACCOUNT);
    expect(await reopened.deviceMetrics(ID, ACCOUNT)).toBeUndefined();
    sqlite.close();
  });

  it('resumes a cleanup interrupted after saving splits without marking the upload failed', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(expiry + day);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { sqlite, recorder } = await recordShortRun();
    await recorder.transition(ID, ACCOUNT, 'completed-local', 'queued', at(63));
    await recorder.setRemote(ID, ACCOUNT, 'remote', 'validating');
    sqlite.exec(`CREATE TRIGGER interrupt_cleanup BEFORE DELETE ON activity_location_samples
      BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
    await recorder.applyRemoteStatus((await recorder.get(ID, ACCOUNT))!, 'derived');
    const saved = await recorder.deviceMetrics(ID, ACCOUNT);
    expect(saved?.splits.length).toBeGreaterThan(0);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(pointsLeft(sqlite)).toBe(12);
    sqlite.exec('DROP TRIGGER interrupt_cleanup');
    await recorder.initialize();
    expect(await recorder.get(ID, ACCOUNT)).toMatchObject({ state: 'processed' });
    expect(await recorder.deviceMetrics(ID, ACCOUNT)).toEqual(saved);
    expect(pointsLeft(sqlite)).toBe(0);
    sqlite.close();
  });

  it.each(['derived', 'rejected', 'deleted'] as const)(
    'expires a %s run exactly 30 days after completion, even without restarting',
    async (status) => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(expiry - 1);
      const { sqlite, recorder } = await recordShortRun();
      await recorder.transition(ID, ACCOUNT, 'completed-local', 'queued', at(63));
      await recorder.setRemote(ID, ACCOUNT, 'remote', 'validating');
      const processed = await recorder.applyRemoteStatus(
        (await recorder.get(ID, ACCOUNT))!,
        status
      );
      await recorder.initialize();
      expect(pointsLeft(sqlite)).toBe(12);
      now.mockReturnValue(expiry);
      await recorder.purgeExpiredSamples();
      expect(pointsLeft(sqlite)).toBe(0);
      expect(await recorder.get(ID, ACCOUNT)).toEqual(processed);
      if (status !== 'derived') expect(await recorder.deviceMetrics(ID, ACCOUNT)).toBeUndefined();
      sqlite.close();
    }
  );

  it('protects old recordings, unsent and unconfirmed uploads until the server settles them', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(expiry + day);
    const { sqlite, recorder } = await recordShortRun();
    const points = await recorder.samples(ID, ACCOUNT);
    for (const [state, remoteId, status] of [
      ['active', null, null],
      ['paused', null, null],
      ['resumed', null, null],
      ['finishing', null, null],
      ['completed-local', null, null],
      ['queued', null, null],
      ['syncing', 'remote', 'received'],
      ['failed', 'remote', 'received'],
      ['queued', 'remote', 'validating'],
      ['queued', 'remote', 'accepted'],
      ['processed', null, 'derived'],
      ['processed', 'remote', 'validating'],
      ['processed', 'remote', null]
    ] as const) {
      sqlite
        .prepare('UPDATE recorded_activities SET state = ?, remote_id = ?, remote_status = ?')
        .run(state, remoteId, status);
      await recorder.initialize();
      expect(await recorder.samples(ID, ACCOUNT), state).toEqual(points);
    }
    // Older builds left processed rows without a known status. A later refresh confirms it.
    await recorder.applyRemoteStatus((await recorder.get(ID, ACCOUNT))!, 'derived');
    expect(pointsLeft(sqlite)).toBe(0);
    sqlite.close();
  });

  it('retries an interrupted upload unchanged and expires it as soon as processing is confirmed', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(expiry + day);
    const { sqlite, recorder } = await recordShortRun();
    const chunks = samplesToChunks(await recorder.samples(ID, ACCOUNT), true);
    await recorder.transition(ID, ACCOUNT, 'completed-local', 'queued', at(63));
    await recorder.transition(ID, ACCOUNT, 'queued', 'syncing', at(64));
    await recorder.setRemote(ID, ACCOUNT, 'remote', 'received');
    const reopened = sqliteRecorder(sqlite).recorder;
    await reopened.initialize();
    const api = {
      recoverActivitySync: vi.fn().mockResolvedValue({ status: 'received', missingSequences: [0] }),
      uploadActivityChunk: vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(undefined),
      finalizeActivity: vi.fn().mockResolvedValue({ status: 'derived' })
    };
    const sync = createActivitySyncCoordinator(api as never, reopened);
    await sync.syncPending(ACCOUNT);
    expect((await reopened.get(ID, ACCOUNT))?.state).toBe('failed');
    await reopened.initialize();
    expect(samplesToChunks(await reopened.samples(ID, ACCOUNT), true)).toEqual(chunks);
    await sync.syncPending(ACCOUNT);
    expect(api.uploadActivityChunk).toHaveBeenCalledTimes(2);
    expect(api.uploadActivityChunk.mock.calls[1]).toEqual(api.uploadActivityChunk.mock.calls[0]);
    expect(await reopened.get(ID, ACCOUNT)).toMatchObject({
      state: 'processed',
      remoteStatus: 'derived'
    });
    expect(pointsLeft(sqlite)).toBe(0);
    sqlite.close();
  });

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

describe('one safety share reservation per run', () => {
  it.each(['finish', 'discard', 'remove'] as const)(
    'persists the stop across an offline %s and restart without affecting the next run',
    async (action) => {
      const { sqlite, recorder } = sqliteRecorder();
      await recorder.initialize();
      expect(await recorder.safety.reserve(ACCOUNT, ID)).toBe(ID);
      expect(await recorder.safety.reserve(ACCOUNT, 'another-contact')).toBe(ID);
      expect(await recorder.safety.hasRecording(ACCOUNT, ID)).toBe(false);
      expect(await recorder.safety.nextRecordingId('other')).toBeUndefined();
      const start = async (id: string) =>
        recorder.create({
          id,
          accountId: ACCOUNT,
          movementType: 'run',
          state: 'active',
          startedAt: at(0),
          updatedAt: at(0),
          lastHeartbeatAt: at(0)
        });
      await start(ID);
      expect(await recorder.safety.hasRecording(ACCOUNT, ID)).toBe(true);
      expect(await recorder.safety.hasRecording('other', ID)).toBe(false);
      expect(await recorder.safety.hasRecording(ACCOUNT, 'another-run')).toBe(false);
      expect(await recorder.safety.nextRecordingId(ACCOUNT)).toBeUndefined();
      await recorder.transition(ID, ACCOUNT, 'active', 'paused', at(5));
      expect(await recorder.safety.hasRecording(ACCOUNT, ID)).toBe(true);
      expect(await recorder.safety.suppressed(ACCOUNT)).toEqual(new Set());
      if (action === 'remove') await recorder.remove(ID, ACCOUNT);
      else if (action === 'discard')
        await recorder.transition(ID, ACCOUNT, 'paused', 'discarded', at(6));
      else await recorder.transition(ID, ACCOUNT, 'paused', 'finishing', at(6));
      expect(await recorder.safety.hasRecording(ACCOUNT, ID)).toBe(false);
      const api = {
        stopSafetyShare: vi.fn(),
        stopSafetyRecording: vi.fn().mockRejectedValueOnce(new Error('offline'))
      };
      expect(await recorder.safety.flush(ACCOUNT, api)).toBe(false);
      const reopened = sqliteRecorder(sqlite).recorder;
      await reopened.initialize();
      await reopened.safety.flush('other', api);
      expect(api.stopSafetyRecording).toHaveBeenCalledTimes(1);
      expect(await reopened.safety.suppressed(ACCOUNT)).toEqual(new Set([ID]));
      expect(await reopened.safety.reserve(ACCOUNT, 'run-2')).toBe('run-2');
      await start('run-2');
      expect(await reopened.safety.flush(ACCOUNT, api)).toBe(true);
      await reopened.safety.flush(ACCOUNT, api);
      expect(api.stopSafetyRecording.mock.calls).toEqual([
        [ID, ACCOUNT],
        [ID, ACCOUNT]
      ]);
      expect(await reopened.safety.suppressed(ACCOUNT)).toEqual(new Set());
      sqlite.close();
    }
  );

  it('queues a manual stop before contacting the API and retries only for the same account', async () => {
    const { sqlite, recorder } = sqliteRecorder();
    await recorder.initialize();
    const api = {
      stopSafetyRecording: vi.fn(),
      stopSafetyShare: vi.fn().mockRejectedValueOnce(new Error('offline'))
    };
    await recorder.safety.stopShare(ACCOUNT, 'share');
    expect(await recorder.safety.flush(ACCOUNT, api)).toBe(false);
    expect(await recorder.safety.suppressed(ACCOUNT)).toEqual(new Set(['share']));
    await recorder.safety.flush('someone-else', api);
    expect(api.stopSafetyShare).toHaveBeenCalledTimes(1);
    await recorder.safety.flush(ACCOUNT, api);
    expect(api.stopSafetyShare).toHaveBeenLastCalledWith('share', ACCOUNT);
    expect(await recorder.safety.suppressed(ACCOUNT)).toEqual(new Set());
    sqlite.close();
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
});
