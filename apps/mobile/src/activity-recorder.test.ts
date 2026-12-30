import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  ACTIVITY_RECORDER_SCHEMA_VERSION,
  acceptedSegment,
  createActivityRecorder,
  isWeakGpsSample,
  type ActivitySession,
  type RecorderDatabase
} from './activity-recorder-core.js';

class MemoryDatabase implements RecorderDatabase {
  session: ActivitySession | undefined;
  samples: Array<{
    activityId: string;
    recordedAt: string;
    latitude: number;
    longitude: number;
    accuracy: number | null;
    altitude: number | null;
    disposition?: string;
    segmentBreak?: boolean;
  }> = [];
  schema = '';
  async execAsync(sql: string) {
    this.schema = sql;
  }
  async runAsync(sql: string, ...params: unknown[]) {
    if (sql.startsWith("DELETE FROM recorded_activities WHERE state IN ('prepare', 'acquiring')")) {
      const changes = this.session && ['prepare', 'acquiring'].includes(this.session.state) ? 1 : 0;
      if (changes) this.session = undefined;
      return { changes };
    }
    if (sql.startsWith('INSERT INTO recorded_activities')) {
      const [
        id,
        accountId,
        movementType,
        state,
        startedAt,
        updatedAt,
        pausedAt,
        completedAt,
        lastHeartbeatAt
      ] = params as [
        string,
        string,
        string,
        string,
        string,
        string,
        string | undefined,
        string | undefined,
        string
      ];
      this.session = {
        id,
        accountId,
        movementType: movementType as ActivitySession['movementType'],
        state: state as ActivitySession['state'],
        startedAt,
        updatedAt,
        pausedAt: pausedAt || undefined,
        completedAt: completedAt || undefined,
        durationSeconds: 0,
        distanceMeters: 0,
        acceptedSamples: 0,
        lastHeartbeatAt,
        // The mode columns are the last three parameters; held under the
        // aliases the session select reads them back as.
        ...({ runMode: params[13], questId: params[14], ghostClaimId: params[15] } as object)
      };
    } else if (sql.startsWith('INSERT OR IGNORE INTO activity_location_samples')) {
      const [
        activityId,
        recordedAt,
        latitude,
        longitude,
        accuracy,
        altitude,
        disposition,
        segmentBreak
      ] = params as [string, string, number, number, number | null, number | null, string, number];
      this.samples.push({
        activityId,
        recordedAt,
        latitude,
        longitude,
        accuracy,
        altitude,
        disposition,
        segmentBreak: Boolean(segmentBreak)
      });
    } else if (sql.includes('SET account_id')) {
      const stored = this.session;
      if (stored && stored.accountId === params[1]) stored.accountId = params[0] as string;
    } else if (sql.includes('SET state = CASE WHEN')) {
      this.session!.state = this.session!.state === 'resumed' ? 'active' : this.session!.state;
      this.session!.distanceMeters += params[0] as number;
      this.session!.durationSeconds += params[1] as number;
      this.session!.acceptedSamples += params[2] as number;
      this.session!.updatedAt = params[3] as string;
    } else if (sql.includes('SET distance_meters')) {
      this.session!.distanceMeters += params[0] as number;
      this.session!.durationSeconds += params[1] as number;
      this.session!.acceptedSamples++;
      this.session!.updatedAt = params[2] as string;
    } else if (sql.includes('SET state')) {
      if (!this.session || this.session.state !== params.at(-1)) return { changes: 0 };
      this.session.state = params[0] as ActivitySession['state'];
      this.session.updatedAt = params[1] as string;
    } else if (sql.includes('SET updated_at')) {
      this.session!.updatedAt = params[0] as string;
    } else if (sql.startsWith('DELETE')) this.session = undefined;
    return { changes: 1 };
  }
  async getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null> {
    if (sql.includes('activity_location_samples')) return (this.samples.at(-1) ?? null) as T | null;
    const requestedAccount = sql.includes('WHERE id = ?') ? params[1] : params[0];
    if (sql.includes('account_id') && requestedAccount !== this.session?.accountId) return null;
    if (
      sql.includes('AND state IN') &&
      !['active', 'paused', 'resumed', 'finishing', 'completed-local'].includes(
        this.session?.state ?? ''
      )
    )
      return null;
    return (this.session ?? null) as T | null;
  }
  async getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]> {
    if (sql.includes('activity_location_samples')) {
      if (sql.includes('EXISTS') && params.at(-1) !== this.session?.accountId) return [];
      return this.samples as T[];
    }
    if (
      sql.includes("state NOT IN ('prepare', 'acquiring', 'discarded')") &&
      ['prepare', 'acquiring', 'discarded'].includes(this.session?.state ?? '')
    )
      return [];
    if (sql.includes('WHERE account_id = ?') && params[0] === this.session?.accountId)
      return [this.session] as T[];
    return [];
  }
}

const base = {
  id: 'activity-1',
  accountId: 'account-a',
  movementType: 'run' as const,
  state: 'prepare' as const,
  startedAt: '2026-08-28T10:00:00Z',
  updatedAt: '2026-08-28T10:00:00Z',
  lastHeartbeatAt: '2026-08-28T10:00:00Z'
};

describe('pending runs', () => {
  it('loads only runs still to upload, in history order, and leaves history whole', async () => {
    // Real SQLite: the filter is in the query, which MemoryDatabase can't run.
    const sqlite = new DatabaseSync(':memory:');
    let rowsLoaded = 0;
    const recorder = createActivityRecorder({
      async execAsync(sql) {
        sqlite.exec(sql);
      },
      async runAsync(sql, ...params) {
        return { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) };
      },
      async getFirstAsync(sql, ...params) {
        return (sqlite.prepare(sql).get(...(params as never[])) as never) ?? null;
      },
      async getAllAsync(sql, ...params) {
        const rows = sqlite.prepare(sql).all(...(params as never[]));
        rowsLoaded = rows.length;
        return rows as never;
      }
    });
    await recorder.initialize();

    const states = ['completed-local', 'queued', 'syncing', 'failed', 'processed'] as const;
    const open = [undefined, 'received', 'validating', 'accepted'] as const;
    const settled = ['rejected', 'derived', 'deleted'] as const;
    const runs = states.flatMap((state) =>
      [...open, ...settled].map((status) => ({ id: `${state}:${status ?? 'none'}`, state, status }))
    );
    for (const [index, { id, state, status }] of runs.entries()) {
      // Every run gets its own time, out of step with the order it was saved in.
      const updatedAt = new Date(
        Date.parse(base.startedAt) + ((index * 17) % runs.length) * 60_000
      ).toISOString();
      await recorder.create({ ...base, id, state, updatedAt });
      if (status) await recorder.setRemote(id, base.accountId, `remote-${id}`, status);
    }
    await recorder.create({ ...base, id: 'other', accountId: 'account-b', state: 'queued' });

    const history = await recorder.list(base.accountId);
    expect(history).toHaveLength(runs.length);

    const wanted = (['queued', 'syncing', 'failed'] as const).flatMap((state) =>
      open.map((status) => `${state}:${status ?? 'none'}`)
    );
    const pending = await recorder.listPending(base.accountId);
    expect(rowsLoaded).toBe(wanted.length);
    expect(pending).toEqual(history.filter(({ id }) => wanted.includes(id)));
    expect((await recorder.listPending('account-b')).map(({ id }) => id)).toEqual(['other']);
    sqlite.close();
  });
});

describe('activity recorder', () => {
  it('migrates v6 only once using table metadata and preserves new constraints', async () => {
    const database = new MemoryDatabase();
    const calls: string[] = [];
    database.getFirstAsync = async (sql) =>
      sql === 'PRAGMA user_version' ? ({ user_version: 6 } as never) : null;
    database.getAllAsync = async (sql) =>
      (sql.includes('activity_location_samples')
        ? [{ name: 'activity_id' }]
        : [{ name: 'id' }]) as never;
    database.execAsync = async (sql) => void calls.push(sql);
    await createActivityRecorder(database).initialize();
    expect(calls.join(' ')).toContain('ADD COLUMN disposition');
    expect(calls.join(' ')).toContain('pause_reason');
    expect(calls.join(' ')).toContain('resume-anchor');
  });
  it('restarts a partially completed v4 migration without re-adding remote_id', async () => {
    const database = new MemoryDatabase();
    const calls: string[] = [];
    database.getFirstAsync = async (sql) =>
      sql === 'PRAGMA user_version' ? ({ user_version: 4 } as never) : null;
    database.getAllAsync = async (sql) =>
      (sql.includes('recorded_activities')
        ? [{ name: 'id' }, { name: 'remote_id' }]
        : [{ name: 'id' }]) as never;
    database.execAsync = async (sql) => void calls.push(sql);

    await createActivityRecorder(database).initialize();

    expect(calls.join(' ')).toContain('ADD COLUMN sync_error');
    expect(calls.join(' ')).not.toContain('ADD COLUMN remote_id');
  });
  it('adds nullable remote status metadata once without backfilling processed activity', async () => {
    const database = new MemoryDatabase();
    const calls: string[] = [];
    let remoteStatusAdded = false;
    database.getFirstAsync = async (sql) =>
      sql === 'PRAGMA user_version' ? ({ user_version: 7 } as never) : null;
    database.getAllAsync = async (sql) =>
      (sql.includes('recorded_activities')
        ? [{ name: 'id' }, ...(remoteStatusAdded ? [{ name: 'remote_status' }] : [])]
        : []) as never;
    database.execAsync = async (sql) => {
      calls.push(sql);
      if (sql.includes('ADD COLUMN remote_status')) remoteStatusAdded = true;
    };

    const recorder = createActivityRecorder(database);
    await recorder.initialize();
    await recorder.initialize();

    expect(calls.filter((sql) => sql.includes('ADD COLUMN remote_status'))).toHaveLength(1);
    expect(calls.join(' ')).toContain("remote_status TEXT CHECK (remote_status IN ('received'");
    expect((await recorder.get(base.id, base.accountId))?.remoteStatus).toBeUndefined();
  });
  it('writes server lifecycle metadata with account-scoped predicates', async () => {
    const database = new MemoryDatabase();
    const run = vi.spyOn(database, 'runAsync');
    const recorder = createActivityRecorder(database);
    await recorder.setRemote(base.id, base.accountId, 'remote-1', 'received');
    await recorder.setRemoteStatus(base.id, base.accountId, 'derived');

    expect(run).toHaveBeenCalledWith(
      expect.stringContaining('remote_id = ?, remote_status'),
      'remote-1',
      'received',
      base.id,
      base.accountId
    );
    expect(run).toHaveBeenCalledWith(
      expect.stringContaining('remote_status = ? WHERE id = ? AND account_id = ?'),
      'derived',
      base.id,
      base.accountId
    );
  });
  it('creates WAL-backed versioned account-scoped recording storage', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.initialize();
    expect(database.schema).toContain('journal_mode = WAL');
    expect(database.schema).toContain(`user_version = ${ACTIVITY_RECORDER_SCHEMA_VERSION}`);
    await recorder.create(base);
    await expect(recorder.recover('account-a')).resolves.toBeUndefined();
    await expect(recorder.list('account-a')).resolves.toEqual([]);
    await expect(recorder.discardLegacyPreparation('account-a')).resolves.toBe(1);
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    await expect(recorder.recover('account-a')).resolves.toMatchObject({ id: 'activity-1' });
    await expect(recorder.recover('account-b')).resolves.toBeUndefined();
  });
  it('keeps a completed local result recoverable after a restart', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create({ ...base, state: 'completed-local', completedAt: base.updatedAt });

    await expect(
      recorder.recoverPaused(base.accountId, '2026-08-28T10:02:00Z')
    ).resolves.toMatchObject({
      id: base.id,
      state: 'completed-local'
    });
  });
  it('retains weak samples while dropping unknown, negative, and >100m observations', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    await expect(
      recorder.appendSample(base.id, base.accountId, {
        recordedAt: base.startedAt,
        latitude: 19.076,
        longitude: 72.8777,
        accuracy: 80,
        altitude: null
      })
    ).resolves.toBe(true);
    await expect(
      recorder.appendSample(base.id, base.accountId, {
        recordedAt: '2026-08-28T10:00:01Z',
        latitude: 19,
        longitude: 72,
        accuracy: null,
        altitude: null
      })
    ).resolves.toBe(false);
    await expect(
      recorder.appendSample(base.id, base.accountId, {
        recordedAt: '2026-08-28T10:00:02Z',
        latitude: 19,
        longitude: 72,
        accuracy: 101,
        altitude: null
      })
    ).resolves.toBe(false);
    await recorder.appendSample(base.id, base.accountId, {
      recordedAt: '2026-08-28T10:00:05Z',
      latitude: 19.076,
      longitude: 72.8777,
      accuracy: 8,
      altitude: 10
    });
    const duplicate = {
      recordedAt: '2026-08-28T10:01:00Z',
      latitude: 19.0762,
      longitude: 72.8777,
      accuracy: 8,
      altitude: 11
    };
    await recorder.appendSample(base.id, base.accountId, duplicate);
    // Duplicate foreground watcher callbacks must not inflate distance.
    await expect(recorder.appendSample(base.id, base.accountId, duplicate)).resolves.toBe(false);
    // Only the one segment from the clear anchor at 10:00:05 counts, once.
    const totals = await recorder.get(base.id, base.accountId);
    expect(totals).toMatchObject({ acceptedSamples: 1, durationSeconds: 55 });
    expect(totals?.distanceMeters).toBeCloseTo(22.24, 1);
  });
  it('reads incremental route points only for the owning account', async () => {
    const recorder = createActivityRecorder(new MemoryDatabase());
    await recorder.create({ ...base, state: 'active' });
    await recorder.appendSample(base.id, base.accountId, {
      recordedAt: '2026-08-28T10:00:05Z',
      latitude: 19.076,
      longitude: 72.8777,
      accuracy: 8,
      altitude: null
    });

    await expect(
      recorder.liveSamplesAfter(base.id, 'account-b', '2026-08-28T10:00:00Z')
    ).resolves.toEqual([]);
    await expect(
      recorder.liveSamplesAfter(base.id, base.accountId, '2026-08-28T10:00:00Z')
    ).resolves.toHaveLength(1);
  });
  it('rejects malformed altitude values before they can enter encrypted storage', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create({ ...base, state: 'active' });
    await expect(
      recorder.appendSample(base.id, base.accountId, {
        recordedAt: base.startedAt,
        latitude: 19.076,
        longitude: 72.8777,
        accuracy: 8,
        altitude: Number.NaN
      })
    ).resolves.toBe(false);
    expect(database.samples).toEqual([]);
  });
  it('classifies 50–100m samples as weak GPS while unknown accuracy is not retained', () => {
    expect(
      isWeakGpsSample({
        recordedAt: base.startedAt,
        latitude: 19.076,
        longitude: 72.8777,
        accuracy: 80,
        altitude: null
      })
    ).toBe(true);
    expect(
      isWeakGpsSample({
        recordedAt: base.startedAt,
        latitude: 19.076,
        longitude: 72.8777,
        accuracy: 8,
        altitude: null
      })
    ).toBe(false);
  });
  it('re-keys legacy local rows to the stable server account UUID with count/checksum verification', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create({ ...base, accountId: 'account:legacy-token-hash' });
    await expect(
      recorder.rekeyLegacyScopes('8e7b0924-12fe-48d7-9bca-2ab3c055fa10', [
        'account:legacy-token-hash'
      ])
    ).resolves.toBe(1);
  });
  it('retains a private sample after a gap while excluding its segment from eligible totals', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    const initial = {
      recordedAt: '2026-08-28T10:00:00Z',
      latitude: 19.076,
      longitude: 72.8777,
      accuracy: 8,
      altitude: null
    };
    const afterGap = { ...initial, recordedAt: '2026-08-28T10:01:01Z', latitude: 19.077 };

    await recorder.appendSample(base.id, base.accountId, initial);
    await recorder.appendSample(base.id, base.accountId, afterGap);

    expect(await recorder.samples(base.id, base.accountId)).toMatchObject([
      { ...initial, activityId: base.id },
      { ...afterGap, activityId: base.id }
    ]);
    await expect(recorder.get(base.id, base.accountId)).resolves.toMatchObject({
      acceptedSamples: 1,
      distanceMeters: 0,
      durationSeconds: 0
    });
    expect(acceptedSegment(initial, afterGap)).toEqual({ distanceMeters: 0, durationSeconds: 0 });
  });
  it('keeps weak, dropped, impossible, and gap observations account-scoped with no eligible bridge', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    await recorder.appendSample(base.id, base.accountId, {
      recordedAt: '2026-08-28T10:00:00Z',
      latitude: 19,
      longitude: 72,
      accuracy: 8,
      altitude: null
    });
    await recorder.appendSample(base.id, base.accountId, {
      recordedAt: '2026-08-28T10:00:05Z',
      latitude: 19.0001,
      longitude: 72.0001,
      accuracy: 80,
      altitude: null
    });
    await recorder.appendSample(base.id, base.accountId, {
      recordedAt: '2026-08-28T10:01:06Z',
      latitude: 19.0002,
      longitude: 72.0002,
      accuracy: 8,
      altitude: null
    });
    await expect(recorder.liveSamples(base.id, 'account-b')).resolves.toEqual([]);
    await expect(recorder.liveSamples(base.id, base.accountId)).resolves.toMatchObject([
      { disposition: 'usable' },
      { disposition: 'weak-accuracy', segmentBreak: true },
      { disposition: 'gap-anchor', segmentBreak: true }
    ]);
    await expect(recorder.get(base.id, base.accountId)).resolves.toMatchObject({
      acceptedSamples: 1,
      distanceMeters: 0
    });
  });
  it('counts time and distance again from the point after a break', async () => {
    const recorder = createActivityRecorder(new MemoryDatabase());
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    const at = (second: number, accuracy = 8) => ({
      recordedAt: new Date(Date.parse('2026-08-28T10:00:00Z') + second * 1_000).toISOString(),
      latitude: 19 + second * 0.00002,
      longitude: 72,
      accuracy,
      altitude: null
    });
    await recorder.appendSample(base.id, base.accountId, at(0));
    await recorder.appendSample(base.id, base.accountId, at(5, 80));
    await recorder.appendSample(base.id, base.accountId, at(10));
    await recorder.appendSample(base.id, base.accountId, at(15));
    await recorder.appendSample(base.id, base.accountId, at(20));
    await expect(recorder.liveSamples(base.id, base.accountId)).resolves.toMatchObject([
      { disposition: 'usable' },
      { disposition: 'weak-accuracy' },
      { disposition: 'gap-anchor' },
      { disposition: 'usable' },
      { disposition: 'usable' }
    ]);
    await expect(recorder.get(base.id, base.accountId)).resolves.toMatchObject({
      durationSeconds: 10
    });
  });
  it('drops a GPS spike but counts the next step from it, as the server does', async () => {
    const recorder = createActivityRecorder(new MemoryDatabase());
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    const at = (second: number, latitude: number) => ({
      recordedAt: new Date(Date.parse('2026-08-28T10:00:00Z') + second * 1_000).toISOString(),
      latitude,
      longitude: 72,
      accuracy: 8,
      altitude: null
    });
    await recorder.appendSample(base.id, base.accountId, at(0, 19));
    // 1 km in 5 s: too fast to be running.
    await recorder.appendSample(base.id, base.accountId, at(5, 19.009));
    await recorder.appendSample(base.id, base.accountId, at(10, 19.00905));
    await expect(recorder.liveSamples(base.id, base.accountId)).resolves.toMatchObject([
      { disposition: 'usable' },
      { disposition: 'impossible-segment' },
      { disposition: 'usable' }
    ]);
    await expect(recorder.get(base.id, base.accountId)).resolves.toMatchObject({
      durationSeconds: 5
    });
  });
  it('counts a batch of points delivered at once only once', async () => {
    const recorder = createActivityRecorder(new MemoryDatabase());
    await recorder.create(base);
    await recorder.transition(base.id, base.accountId, 'prepare', 'acquiring', base.startedAt);
    await recorder.transition(base.id, base.accountId, 'acquiring', 'active', base.startedAt);
    const at = (second: number) => ({
      recordedAt: new Date(Date.parse('2026-08-28T10:00:00Z') + second * 1_000).toISOString(),
      latitude: 19 + second * 0.00002,
      longitude: 72,
      accuracy: 8,
      altitude: null
    });
    await recorder.appendSample(base.id, base.accountId, at(0));
    // Android hands a locked phone's points over in one batch, and the
    // listener does not wait for one to be saved before the next.
    await Promise.all(
      [5, 10, 15].map((s) => recorder.appendSample(base.id, base.accountId, at(s)))
    );
    await expect(recorder.get(base.id, base.accountId)).resolves.toMatchObject({
      acceptedSamples: 4,
      durationSeconds: 15
    });
  });
  it('recovers an interrupted session paused so GPS needs explicit resume', async () => {
    const recorder = createActivityRecorder(new MemoryDatabase());
    await recorder.create({ ...base, state: 'active' });
    await expect(
      recorder.recoverPaused(base.accountId, '2026-08-28T10:01:00Z')
    ).resolves.toMatchObject({ state: 'paused' });
  });
  it('accepts only durable lifecycle transitions', async () => {
    const recorder = createActivityRecorder(new MemoryDatabase());
    await recorder.create(base);
    await expect(
      recorder.transition(base.id, base.accountId, 'prepare', 'active', base.startedAt)
    ).rejects.toThrow('Invalid recording transition');
  });
  it('adds the run mode columns once on upgrade, leaving older runs without a mode (M9 9.5)', async () => {
    const database = new MemoryDatabase();
    const calls: string[] = [];
    let added = false;
    database.getFirstAsync = async (sql) =>
      sql === 'PRAGMA user_version' ? ({ user_version: 9 } as never) : null;
    database.getAllAsync = async (sql) =>
      (sql.includes('recorded_activities')
        ? [
            { name: 'id' },
            ...(added
              ? ['run_mode', 'quest_id', 'ghost_claim_id', 'refused_run_mode'].map((name) => ({
                  name
                }))
              : [])
          ]
        : []) as never;
    database.execAsync = async (sql) => {
      calls.push(sql);
      if (sql.includes('ADD COLUMN refused_run_mode')) added = true;
    };
    const recorder = createActivityRecorder(database);
    await recorder.initialize();
    await recorder.initialize();
    for (const column of ['run_mode', 'quest_id', 'ghost_claim_id', 'refused_run_mode'])
      expect(calls.filter((sql) => sql.includes(`ADD COLUMN ${column} `))).toHaveLength(1);
    expect(calls.join(' ')).toContain("run_mode IN ('free', 'turf', 'quest', 'ghost')");
  });
  it('adds the altitude upload flag once on upgrade, off for runs already recorded (M9 9.9)', async () => {
    const database = new MemoryDatabase();
    const calls: string[] = [];
    let added = false;
    database.getFirstAsync = async (sql) =>
      sql === 'PRAGMA user_version' ? ({ user_version: 10 } as never) : null;
    database.getAllAsync = async (sql) =>
      (sql.includes('recorded_activities')
        ? [{ name: 'id' }, ...(added ? [{ name: 'upload_altitude' }] : [])]
        : []) as never;
    database.execAsync = async (sql) => {
      calls.push(sql);
      if (sql.includes('ADD COLUMN upload_altitude')) added = true;
    };
    const recorder = createActivityRecorder(database);
    await recorder.initialize();
    await recorder.initialize();
    const adds = calls.filter((sql) => sql.includes('ADD COLUMN upload_altitude'));
    expect(adds).toEqual([
      'ALTER TABLE recorded_activities ADD COLUMN upload_altitude INTEGER NOT NULL DEFAULT 0;'
    ]);
    expect(calls.some((sql) => sql.includes('ADD COLUMN run_mode'))).toBe(false);
  });
  it('records new runs with the altitude upload flag on', async () => {
    const database = new MemoryDatabase();
    const run = vi.spyOn(database, 'runAsync');
    await createActivityRecorder(database).create({ ...base, state: 'active' });
    expect(String(run.mock.calls[0]![0])).toMatch(/upload_altitude\)\s+VALUES \([^)]*, 1\)/);
  });
  it.each([
    [{ mode: 'free' as const }, [null, null]],
    [{ mode: 'turf' as const }, [null, null]],
    [{ mode: 'quest' as const, questId: 'quest-1' }, ['quest-1', null]],
    [{ mode: 'ghost' as const, ghostClaimId: 'claim-1' }, [null, 'claim-1']]
  ])('stores and reads back a %o run', async (runStart, [questId, ghostClaimId]) => {
    const database = new MemoryDatabase();
    const run = vi.spyOn(database, 'runAsync');
    const recorder = createActivityRecorder(database);
    await recorder.create({ ...base, state: 'active', runStart });
    expect(run.mock.calls[0]!.slice(-3)).toEqual([runStart.mode, questId, ghostClaimId]);
    await expect(recorder.get(base.id, base.accountId)).resolves.toMatchObject({ runStart });
  });
  it('reads a run with no mode, or a mode missing its target, as a pre-mode run', async () => {
    const database = new MemoryDatabase();
    const recorder = createActivityRecorder(database);
    await recorder.create({ ...base, state: 'active' });
    expect((await recorder.get(base.id, base.accountId))?.runStart).toBeUndefined();
    Object.assign(database.session!, { runMode: 'quest', questId: null });
    expect((await recorder.get(base.id, base.accountId))?.runStart).toBeUndefined();
  });
  it('re-saves the fallback mode only while the run has no server copy', async () => {
    const database = new MemoryDatabase();
    const run = vi.spyOn(database, 'runAsync');
    await createActivityRecorder(database).setRunStart(
      base.id,
      base.accountId,
      { mode: 'turf' },
      'ghost'
    );
    expect(run).toHaveBeenCalledWith(
      expect.stringContaining('WHERE id = ? AND account_id = ? AND remote_id IS NULL'),
      'turf',
      null,
      null,
      'ghost',
      base.id,
      base.accountId
    );
  });
});
