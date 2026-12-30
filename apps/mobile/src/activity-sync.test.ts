import { describe, expect, it, vi } from 'vitest';
import { canTransition, type ActivitySession } from './activity-recorder-core.js';
import { createActivitySyncCoordinator, samplesToChunks } from './activity-sync.js';
import { aggregateChecksum, ApiFailure, chunkChecksum, MobileApiClient } from './api-client.js';
import { AuthFailure } from './auth-failure.js';
import { createAuthStorage } from './auth-storage-core.js';

const session: ActivitySession = {
  id: 'local-1',
  accountId: 'account-1',
  movementType: 'run',
  state: 'queued',
  startedAt: '2026-08-28T06:00:00Z',
  updatedAt: '2026-08-28T06:01:00Z',
  completedAt: '2026-08-28T06:01:00Z',
  durationSeconds: 60,
  distanceMeters: 100,
  acceptedSamples: 2,
  lastHeartbeatAt: '2026-08-28T06:01:00Z'
};
const samples = [
  {
    recordedAt: '2026-08-28T06:00:00Z',
    latitude: 19.076,
    longitude: 72.877,
    accuracy: 8,
    altitude: null
  },
  {
    recordedAt: '2026-08-28T06:00:05Z',
    latitude: 19.0761,
    longitude: 72.8771,
    accuracy: 8,
    altitude: null
  }
];

const recorder = (stored: ActivitySession) => ({
  samples: vi.fn().mockResolvedValue(samples),
  transition: vi.fn(async (_id: string, _account: string, from: string, to: string) => {
    if (stored.state !== from) return false;
    // Like the real recorder: an impossible step throws.
    if (!canTransition(from as ActivitySession['state'], to as ActivitySession['state']))
      throw new Error(`Invalid recording transition: ${from} -> ${to}`);
    stored.state = to as ActivitySession['state'];
    return true;
  }),
  setRemote: vi.fn(
    async (
      _id: string,
      _account: string,
      remoteId: string,
      remoteStatus?: ActivitySession['remoteStatus']
    ) => {
      stored.remoteId = remoteId;
      stored.remoteStatus = remoteStatus;
    }
  ),
  setRunStart: vi.fn(
    async (
      _id: string,
      _account: string,
      start: ActivitySession['runStart'],
      refused: ActivitySession['refusedRunMode']
    ) => {
      stored.runStart = start;
      stored.refusedRunMode = refused;
    }
  ),
  setRemoteStatus: vi.fn(
    async (_id: string, _account: string, status: ActivitySession['remoteStatus']) => {
      stored.remoteStatus = status;
    }
  ),
  applyRemoteStatus: vi.fn(
    async (_session: ActivitySession, status: ActivitySession['remoteStatus']) => {
      stored.remoteStatus = status;
      if (['derived', 'rejected', 'deleted'].includes(status ?? '')) stored.state = 'processed';
      return stored;
    }
  ),
  get: vi.fn(async () => stored),
  markSyncFailure: vi.fn(async () => {
    stored.state = 'failed';
  }),
  list: vi.fn(),
  listPending: vi.fn()
});

describe('samplesToChunks heart rate (ADR-0020 6b)', () => {
  it('sends a strap reading only on points that have one', () => {
    const points = samplesToChunks([
      { ...samples[0]!, heartRateBpm: 148 },
      { ...samples[1]!, heartRateBpm: null }
    ])[0]!.points;
    expect(points[0]).toMatchObject({ heartRateBpm: 148 });
    expect(points[1]).not.toHaveProperty('heartRateBpm');
  });
  it('leaves a run recorded without a strap byte for byte as before', () => {
    const fromDatabase = samples.map((sample) => ({ ...sample, heartRateBpm: null }));
    expect(JSON.stringify(samplesToChunks(fromDatabase, true))).toBe(
      JSON.stringify(samplesToChunks(samples, true))
    );
  });
});

describe('samplesToChunks mock location (B100)', () => {
  it('marks only the points Android flagged', () => {
    const points = samplesToChunks([{ ...samples[0]!, mocked: true }, samples[1]!])[0]!.points;
    expect(points[0]).toMatchObject({ mocked: true });
    expect(points[1]).not.toHaveProperty('mocked');
  });
  it('leaves a run with no flagged point byte for byte as before', () => {
    const read = samples.map((sample) => ({ ...sample, mocked: false }));
    expect(JSON.stringify(samplesToChunks(read, true))).toBe(
      JSON.stringify(samplesToChunks(samples, true))
    );
  });
});

describe('samplesToChunks pauses (B38)', () => {
  it('marks only the first point after a pause, even when it opens a chunk', () => {
    const chunks = samplesToChunks([samples[0]!, { ...samples[1]!, afterPause: true }], true, 250);
    expect(chunks[0]!.points[0]).not.toHaveProperty('afterPause');
    expect(chunks[0]!.points[1]).toMatchObject({ afterPause: true });
    const long = Array.from({ length: 251 }, (_, index) => ({
      ...samples[0]!,
      recordedAt: new Date(Date.parse(session.startedAt) + index * 1_000).toISOString(),
      ...(index === 250 ? { afterPause: true } : {})
    }));
    const [first, second] = samplesToChunks(long, true, 250);
    expect(JSON.stringify(first)).not.toContain('afterPause');
    expect(second!.points).toEqual([expect.objectContaining({ afterPause: true })]);
  });
  it('leaves a run with no marked point byte for byte as before', () => {
    const read = samples.map((sample) => ({ ...sample, afterPause: false }));
    expect(JSON.stringify(samplesToChunks(read, true))).toBe(
      JSON.stringify(samplesToChunks(samples, true))
    );
  });
});

describe('samplesToChunks altitude (M9 9.9)', () => {
  const withAltitude = [
    { ...samples[0]!, altitude: 12.5 },
    { ...samples[1]!, altitude: null }
  ];
  it('sends altitude only when asked, and only where the fix has one', () => {
    expect(samplesToChunks(withAltitude, true)[0]!.points).toEqual([
      expect.objectContaining({ altitudeMeters: 12.5 }),
      expect.not.objectContaining({ altitudeMeters: expect.anything() })
    ]);
  });
  it('leaves an older run byte for byte as before, so a part-done upload still finalizes', () => {
    expect(JSON.stringify(samplesToChunks(withAltitude))).not.toContain('altitude');
    expect(samplesToChunks(withAltitude)).toEqual(samplesToChunks(samples));
  });
  it('uploads altitude for a run recorded with it', async () => {
    const recorded = { ...session, uploadsAltitude: true };
    const api = {
      createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [0] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    };
    const local = {
      ...recorder({ ...recorded }),
      samples: vi.fn().mockResolvedValue(withAltitude)
    };
    await createActivitySyncCoordinator(api as never, local as never).sync(recorded);
    expect(api.uploadActivityChunk).toHaveBeenCalledWith(
      'remote-1',
      samplesToChunks(withAltitude, true)[0],
      'account-1'
    );
  });
});

describe('activity sync coordinator', () => {
  const accountSession = (accountId: string) => ({
    accessToken: `${globalThis.btoa(JSON.stringify({ sub: accountId }))}.signature`,
    refreshToken: `refresh-${accountId}`,
    expiresInSeconds: 900
  });

  const realClient = () => {
    const values = new Map<string, string>();
    const auth = createAuthStorage({
      async getItemAsync(key) {
        return values.get(key) ?? null;
      },
      async setItemAsync(key, value) {
        values.set(key, value);
      },
      async deleteItemAsync(key) {
        values.delete(key);
      }
    });
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    return { auth, fetcher, api: new MobileApiClient('https://api.runsphere.test', fetcher, auth) };
  };

  const trace = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...samples[index % samples.length]!,
      recordedAt: new Date(Date.parse(session.startedAt) + index * 5000).toISOString()
    }));

  it.each([251, 360, 500, 501])(
    'sends %i points in groups of 500 without a recovery GET on a new run',
    async (count) => {
      const { auth, fetcher, api } = realClient();
      await auth.save(accountSession(session.accountId));
      const stored = { ...session, uploadChunkSize: 500 as const };
      const local = recorder(stored);
      const fixes = trace(count);
      local.samples.mockResolvedValue(fixes);
      const chunks = samplesToChunks(fixes);
      expect(chunks.map((chunk) => chunk.points.length)).toEqual(count <= 500 ? [count] : [500, 1]);
      expect(chunks.flatMap((chunk) => chunk.points.map((point) => point.recordedAt))).toEqual(
        fixes.map((fix) => fix.recordedAt)
      );
      fetcher.mockResolvedValueOnce(
        Response.json({ id: 'remote', status: 'received' }, { status: 201 })
      );
      chunks.forEach(() => fetcher.mockResolvedValueOnce(new Response(null, { status: 204 })));
      fetcher.mockResolvedValueOnce(
        Response.json({ id: 'remote', status: 'validating' }, { status: 202 })
      );
      const result = await createActivitySyncCoordinator(api, local as never).sync({ ...stored });
      expect(result.status?.status).toBe('validating');
      expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual([
        'POST',
        ...chunks.map(() => 'PUT'),
        'POST'
      ]);
      expect(local.setRemote).toHaveBeenCalledWith(
        session.id,
        session.accountId,
        'remote',
        'received'
      );
      for (const chunk of chunks) {
        const init = fetcher.mock.calls[chunk.sequence + 1]![1]!;
        expect(JSON.parse(String(init.body))).toEqual(chunk);
        expect(new Headers(init.headers).get('x-chunk-checksum')).toBe(chunkChecksum(chunk));
      }
      expect(JSON.parse(String(fetcher.mock.calls.at(-1)![1]!.body))).toEqual({
        expectedChunkCount: chunks.length,
        checksum: aggregateChecksum(chunks)
      });
    }
  );

  it.each([250, 500] as const)(
    'recovers a replayed create and keeps %i-point boundaries on retry',
    async (uploadChunkSize) => {
      const { auth, fetcher, api } = realClient();
      await auth.save(accountSession(session.accountId));
      const stored = { ...session, uploadChunkSize };
      const local = recorder(stored);
      const fixes = trace(uploadChunkSize + 1);
      local.samples.mockResolvedValue(fixes);
      const chunks = samplesToChunks(fixes, false, uploadChunkSize);
      const remote = { id: 'remote', status: 'received' };
      fetcher
        .mockResolvedValueOnce(Response.json(remote, { status: 200 }))
        .mockResolvedValueOnce(Response.json({ ...remote, missingSequences: [1] }))
        .mockRejectedValueOnce(new TypeError('connection lost'))
        .mockResolvedValueOnce(Response.json({ ...remote, missingSequences: [] }))
        .mockResolvedValueOnce(Response.json({ ...remote, status: 'validating' }, { status: 202 }));
      const sync = createActivitySyncCoordinator(api, local as never);
      const failed = await sync.sync({ ...stored });
      expect(failed.session).toMatchObject({ state: 'failed', remoteId: 'remote' });
      const result = await sync.sync({ ...stored });
      expect(result.status?.status).toBe('validating');
      expect(fetcher.mock.calls.map(([url]) => String(url).split('/').pop())).toEqual([
        'activities',
        'sync?expectedChunkCount=2',
        'chunks',
        'sync?expectedChunkCount=2',
        'finalize'
      ]);
      expect(JSON.parse(String(fetcher.mock.calls[2]![1]!.body))).toEqual(chunks[1]);
      expect(JSON.parse(String(fetcher.mock.calls[4]![1]!.body))).toEqual({
        expectedChunkCount: 2,
        checksum: aggregateChecksum(chunks)
      });
    }
  );

  it('does not create a legacy no-mode run under an account signed in during sample loading', async () => {
    const { auth, fetcher, api } = realClient();
    await auth.save(accountSession(session.accountId));
    let release!: (value: typeof samples) => void;
    const held = new Promise<typeof samples>((resolve) => (release = resolve));
    const stored = { ...session };
    const local = { ...recorder(stored), samples: vi.fn(() => held) };
    const pending = createActivitySyncCoordinator(api, local as never).sync({ ...stored });
    await vi.waitFor(() => expect(local.samples).toHaveBeenCalled());
    await auth.save(accountSession('account-b'));
    release(samples);
    await pending;
    expect(fetcher).not.toHaveBeenCalled();
    expect(local.setRemote).not.toHaveBeenCalled();
    expect(stored.state).toBe('failed');
  });

  it('does not treat another account ownership refusal as a successful profile deletion', async () => {
    const { auth, fetcher, api } = realClient();
    await auth.save(accountSession(session.accountId));
    const stored = { ...session, remoteId: 'remote-a' };
    let release!: (value: ActivitySession) => void;
    const held = new Promise<ActivitySession>((resolve) => (release = resolve));
    const local = {
      ...recorder(stored),
      findByRemoteId: vi.fn(() => held),
      remove: vi.fn()
    };
    const pending = createActivitySyncCoordinator(api, local as never).deleteRemote(
      stored.accountId,
      stored.remoteId
    );
    const rejected = expect(pending).rejects.toMatchObject({ kind: 'session-changed' });
    await auth.save(accountSession('account-b'));
    release(stored);
    await rejected;
    expect(fetcher).not.toHaveBeenCalled();
    expect(local.remove).not.toHaveBeenCalled();
  });

  it('retries a failed run: back in the queue, then uploading (found on a phone, M9 9.29)', async () => {
    const failed = { ...session, state: 'failed' as const };
    const stored = { ...failed };
    const api = {
      createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [0] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    };
    const local = recorder(stored);
    const result = await createActivitySyncCoordinator(api as never, local as never).sync(failed);
    expect(local.transition.mock.calls.slice(0, 2).map((call) => [call[2], call[3]])).toEqual([
      ['failed', 'queued'],
      ['queued', 'syncing']
    ]);
    expect(api.finalizeActivity).toHaveBeenCalled();
    expect(result.session.state).toBe('queued');
  });

  it('persists received/validating lifecycle metadata while uploading canonical chunks', async () => {
    const stored = { ...session };
    const api = {
      createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [0] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    };
    const local = recorder(stored);
    const result = await createActivitySyncCoordinator(api as never, local as never).sync(session);

    expect(api.recoverActivitySync).toHaveBeenCalledWith('remote-1', 1, 'account-1');
    expect(api.uploadActivityChunk).toHaveBeenCalledWith(
      'remote-1',
      samplesToChunks(samples)[0],
      'account-1'
    );
    expect(api.finalizeActivity).toHaveBeenCalledWith(
      'remote-1',
      samplesToChunks(samples),
      'account-1'
    );
    expect(local.setRemoteStatus).toHaveBeenLastCalledWith('local-1', 'account-1', 'validating');
    expect(result.session).toMatchObject({ state: 'queued', remoteStatus: 'validating' });
  });

  it('shares one upload between overlapping syncs of the same run', async () => {
    const stored = { ...session, id: 'local-overlap' };
    let created!: (value: { id: string; status: string }) => void;
    const api = {
      createActivity: vi.fn(() => new Promise((resolve) => (created = resolve))),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    };
    const coordinator = createActivitySyncCoordinator(api as never, recorder(stored) as never);

    const first = coordinator.sync({ ...stored });
    // A second caller sees the run as `syncing` and must not start again.
    const second = coordinator.sync({ ...stored, state: 'syncing' });
    await vi.waitFor(() => expect(api.createActivity).toHaveBeenCalled());
    created({ id: 'remote-1', status: 'received' });

    expect(await second).toBe(await first);
    expect(api.createActivity).toHaveBeenCalledTimes(1);
  });

  it('uploads nothing for a run deleted since it was read', async () => {
    const stale = { ...session, id: 'local-gone' };
    const local = recorder({ ...stale, state: 'processed' });
    const api = { createActivity: vi.fn() };

    await createActivitySyncCoordinator(api as never, local as never).sync(stale);

    expect(api.createActivity).not.toHaveBeenCalled();
    expect(local.samples).not.toHaveBeenCalled();
  });

  it('waits for an upload in flight, then deletes the run it created on the server', async () => {
    const stored = { ...session, id: 'local-racing' };
    let created!: (value: { id: string; status: string }) => void;
    const api = {
      createActivity: vi.fn(() => new Promise((resolve) => (created = resolve))),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-9', status: 'received', missingSequences: [] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-9', status: 'validating' }),
      deleteActivity: vi.fn(async () => undefined)
    };
    const local = { ...recorder(stored), remove: vi.fn(async () => undefined) };
    const coordinator = createActivitySyncCoordinator(api as never, local as never);

    const uploading = coordinator.sync({ ...stored });
    await vi.waitFor(() => expect(api.createActivity).toHaveBeenCalled());
    // Deleted from history while the server is still creating it.
    const deleting = coordinator.delete({ ...stored });
    created({ id: 'remote-9', status: 'received' });
    await uploading;
    await deleting;

    expect(api.deleteActivity).toHaveBeenCalledWith('remote-9', stored.accountId);
    expect(local.remove).toHaveBeenCalledWith(stored.id, stored.accountId);
  });

  it('erases the phone route after deleting its matching run-log entry', async () => {
    const stored = { ...session, remoteId: 'remote-1' };
    const api = { deleteActivity: vi.fn().mockResolvedValue(undefined) };
    const local = {
      ...recorder(stored),
      findByRemoteId: vi.fn().mockResolvedValue(stored),
      remove: vi.fn().mockResolvedValue(undefined)
    };

    await createActivitySyncCoordinator(api as never, local as never).deleteRemote(
      stored.accountId,
      'remote-1'
    );

    expect(api.deleteActivity).toHaveBeenCalledWith('remote-1', stored.accountId);
    expect(local.remove).toHaveBeenCalledWith(stored.id, stored.accountId);
  });

  it('sends the verification taken at the start of the run, with the start it belongs to', async () => {
    const verification = {
      method: 'biometric' as const,
      verifiedAt: '2026-08-28T05:59:50Z',
      deviceId: '7f1d0a9e-0000-4000-8000-000000000001'
    };
    const verified = { ...session, verification };
    const api = {
      createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    };
    await createActivitySyncCoordinator(api as never, recorder({ ...verified }) as never).sync(
      verified
    );

    // `startedAt` travels alongside: an offline-first upload may arrive days
    // later, so the server has to check the verification against the run
    // rather than against its own clock.
    expect(api.createActivity).toHaveBeenCalledWith(
      'run',
      'local-1',
      verification,
      session.startedAt,
      undefined,
      'account-1'
    );
  });

  it('uploads a run recorded before the gate shipped rather than holding it back', async () => {
    const api = {
      createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    };
    await createActivitySyncCoordinator(api as never, recorder({ ...session }) as never).sync(
      session
    );

    expect(api.createActivity).toHaveBeenCalledWith(
      'run',
      'local-1',
      undefined,
      session.startedAt,
      undefined,
      'account-1'
    );
  });

  describe('run modes (M9 9.5)', () => {
    const uploading = () => ({
      recoverActivitySync: vi
        .fn()
        .mockResolvedValue({ id: 'remote-1', status: 'received', missingSequences: [] }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'validating' })
    });

    it('sends the mode the run was started as', async () => {
      const quest = { ...session, runStart: { mode: 'quest' as const, questId: 'quest-1' } };
      const api = {
        ...uploading(),
        createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' })
      };
      await createActivitySyncCoordinator(api as never, recorder({ ...quest }) as never).sync(
        quest
      );
      expect(api.createActivity).toHaveBeenCalledWith(
        'run',
        'local-1',
        undefined,
        session.startedAt,
        { mode: 'quest', questId: 'quest-1' },
        'account-1'
      );
    });

    it.each([
      ['a Ghost Race whose ground changed hands', new ApiFailure(404, 'gone'), 'ghost', 'turf'],
      [
        'a Ghost Race the holder closed',
        new ApiFailure(403, 'This run cannot be shown as a ghost.'),
        'ghost',
        'turf'
      ],
      ['a quest no longer open', new ApiFailure(400, 'Take this quest on first'), 'quest', 'free']
    ] as const)('keeps %s as a %s run in its fallback mode', async (_case, failure, from, to) => {
      const start =
        from === 'ghost'
          ? ({ mode: 'ghost', ghostClaimId: 'claim-1' } as const)
          : ({ mode: 'quest', questId: 'quest-1' } as const);
      const stored = { ...session, runStart: start };
      const api = {
        ...uploading(),
        createActivity: vi
          .fn()
          .mockRejectedValueOnce(failure)
          .mockResolvedValueOnce({ id: 'remote-1', status: 'received' })
      };
      const local = recorder(stored);
      const result = await createActivitySyncCoordinator(api as never, local as never).sync({
        ...stored
      });

      expect(local.setRunStart).toHaveBeenCalledWith('local-1', 'account-1', { mode: to }, from);
      expect(api.createActivity).toHaveBeenLastCalledWith(
        'run',
        'local-1',
        undefined,
        session.startedAt,
        { mode: to },
        'account-1'
      );
      expect(result.session).toMatchObject({
        remoteId: 'remote-1',
        runStart: { mode: to },
        refusedRunMode: from
      });
    });

    it('retries a network failure in the same mode, never downgrading it', async () => {
      const ghost = { ...session, runStart: { mode: 'ghost' as const, ghostClaimId: 'claim-1' } };
      const api = {
        ...uploading(),
        createActivity: vi.fn().mockRejectedValue(new AuthFailure('network'))
      };
      const local = recorder({ ...ghost });
      const result = await createActivitySyncCoordinator(api as never, local as never).sync(ghost);
      expect(api.createActivity).toHaveBeenCalledTimes(1);
      expect(local.setRunStart).not.toHaveBeenCalled();
      expect(result.session.state).toBe('failed');
    });

    it('has nothing to fall back to for a refused Turf run', async () => {
      const turf = { ...session, runStart: { mode: 'turf' as const } };
      const api = {
        ...uploading(),
        createActivity: vi.fn().mockRejectedValue(new ApiFailure(400, 'bad'))
      };
      const local = recorder({ ...turf });
      await createActivitySyncCoordinator(api as never, local as never).sync(turf);
      expect(api.createActivity).toHaveBeenCalledTimes(1);
      expect(local.setRunStart).not.toHaveBeenCalled();
    });
  });

  it.each(['rejected', 'derived'] as const)(
    'settles terminal %s server status locally',
    async (status) => {
      const stored = { ...session };
      const api = {
        createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
        recoverActivitySync: vi.fn().mockResolvedValue({ id: 'remote-1', status }),
        uploadActivityChunk: vi.fn(),
        finalizeActivity: vi.fn()
      };
      const local = recorder(stored);
      const result = await createActivitySyncCoordinator(api as never, local as never).sync(
        session
      );

      expect(result.session).toMatchObject({ state: 'processed', remoteStatus: status });
      expect(api.uploadActivityChunk).not.toHaveBeenCalled();
    }
  );

  it('does not retry an already rejected local lifecycle result', async () => {
    const stored = { ...session, state: 'processed' as const, remoteStatus: 'rejected' as const };
    const api = { createActivity: vi.fn() };
    const local = recorder(stored);
    await expect(
      createActivitySyncCoordinator(api as never, local as never).sync(stored)
    ).resolves.toEqual({
      session: stored
    });
    expect(api.createActivity).not.toHaveBeenCalled();
  });

  it.each(['rejected', 'deleted', 'derived'] as const)(
    'does not create a duplicate remote activity for cached terminal %s status',
    async (remoteStatus) => {
      const stored = { ...session, remoteStatus };
      const api = { createActivity: vi.fn() };
      const local = recorder(stored);
      await createActivitySyncCoordinator(api as never, local as never).sync(stored);
      expect(api.createActivity).not.toHaveBeenCalled();
    }
  );

  it('persists fetched detail lifecycle status through the refresh/apply path', async () => {
    const stored = { ...session, remoteId: 'remote-1' };
    const api = {
      activityStatus: vi.fn().mockResolvedValue({
        id: 'remote-1',
        status: 'derived',
        summary: { distanceMeters: 100, durationSeconds: 60, pointCount: 2, privacyTrimmed: false },
        geometry: null
      })
    };
    const local = recorder(stored);
    const result = await createActivitySyncCoordinator(api as never, local as never).refresh(
      stored
    );

    expect(result?.status).toBe('derived');
    expect(local.applyRemoteStatus).toHaveBeenCalledWith(stored, 'derived');
    expect(stored).toMatchObject({ state: 'processed', remoteStatus: 'derived' });
  });

  it('keeps the local run on a temporary delete failure and removes it if retry finds it gone', async () => {
    const uploaded = { ...session, remoteId: 'remote-1' };
    const remove = vi.fn();
    const deleteActivity = vi
      .fn()
      .mockRejectedValueOnce(new ApiFailure(503, 'Unavailable'))
      .mockRejectedValueOnce(new ApiFailure(404, 'Activity not found'));
    const coordinator = createActivitySyncCoordinator(
      { deleteActivity } as never,
      { remove, get: vi.fn(async () => uploaded) } as never
    );

    await expect(coordinator.delete(uploaded)).rejects.toThrow('Unavailable');
    expect(remove).not.toHaveBeenCalled();
    await expect(coordinator.delete(uploaded)).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledExactlyOnceWith(uploaded.id, uploaded.accountId);
  });

  it('does not erase account A’s route when a signed-in account B cannot delete it', async () => {
    const uploaded = { ...session, remoteId: 'remote-a' };
    const remove = vi.fn();
    const activeAccount = 'account-b';
    const deleteActivity = vi.fn(async (_id: string, account: string | undefined) => {
      // The old unbound call produced a server 404 and was treated as a safe
      // repeat delete. The account-bound client instead fails before fetch.
      if (!account) throw new ApiFailure(404, 'Not found');
      if (account !== activeAccount) throw new AuthFailure('session-changed');
    });
    const coordinator = createActivitySyncCoordinator(
      { deleteActivity } as never,
      { remove, get: vi.fn(async () => uploaded) } as never
    );

    await expect(coordinator.delete(uploaded)).rejects.toMatchObject({ kind: 'session-changed' });
    expect(remove).not.toHaveBeenCalled();
  });

  it('settles deleted status and skips all terminal rows during bounded refresh', async () => {
    const deleted = { ...session, remoteId: 'remote-deleted' };
    const rejected = { ...session, id: 'rejected', remoteStatus: 'rejected' as const };
    const derived = { ...session, id: 'derived', remoteStatus: 'derived' as const };
    const stored = { ...deleted };
    const api = {
      activityStatus: vi.fn().mockResolvedValue({ id: 'remote-deleted', status: 'deleted' })
    };
    const local = recorder(stored);
    const coordinator = createActivitySyncCoordinator(api as never, local as never);

    await coordinator.refresh(deleted);
    expect(stored).toMatchObject({ state: 'processed', remoteStatus: 'deleted' });

    // The query leaves these out; the upload itself must refuse them too.
    local.listPending.mockResolvedValue([rejected, derived]);
    await coordinator.syncPending('account-1');
    expect(local.samples).not.toHaveBeenCalled();
  });

  it('syncs the pending runs in order without reading the full history', async () => {
    const pending = (['queued', 'failed', 'syncing'] as const).map((state) => ({
      ...session,
      id: `pending-${state}`,
      state
    }));
    const local = recorder({ ...session });
    local.listPending.mockResolvedValue(pending);
    const coordinator = createActivitySyncCoordinator({} as never, local as never);
    const sync = vi.spyOn(coordinator, 'sync').mockImplementation(async (item) => ({
      session: item
    }));

    const results = await coordinator.syncPending('account-1');

    expect(results.map((result) => result.session)).toEqual(pending);
    expect(sync.mock.calls.map(([item]) => item)).toEqual(pending);
    expect(local.listPending).toHaveBeenCalledExactlyOnceWith('account-1');
    expect(local.list).not.toHaveBeenCalled();
  });

  it('does not turn unknown future server statuses into a local failure', async () => {
    const stored = { ...session };
    const api = {
      createActivity: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'received' }),
      recoverActivitySync: vi.fn().mockResolvedValue({ id: 'remote-1', status: 'future-status' }),
      uploadActivityChunk: vi.fn(),
      finalizeActivity: vi.fn()
    };
    const local = recorder(stored);
    const result = await createActivitySyncCoordinator(api as never, local as never).sync(session);

    expect(result.session.state).toBe('queued');
    expect(local.markSyncFailure).not.toHaveBeenCalled();
  });
});
