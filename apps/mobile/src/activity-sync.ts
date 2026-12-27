import {
  SYNC_CHUNK_SIZE,
  type ActivityRecorder,
  type ActivitySession,
  type LocationSample
} from './activity-recorder-core';
import {
  ApiFailure,
  prepareUploadChunk,
  type ActivityChunk,
  type ActivityDetail,
  type ActivityStatus,
  type MobileApiClient
} from './api-client';
import { runStartFallback } from './run-start';
import { isKnownRemoteStatus, type SyncActivityStatus } from './screens/activity-results-model';

export { SYNC_CHUNK_SIZE };
/**
 * `withAltitude` only for runs recorded from recorder schema 11 (see
 * `ActivitySession.uploadsAltitude`): the chunks of an older run must stay byte
 * for byte what they were, or a part-done upload can never finalize.
 */
export const samplesToChunks = (
  samples: readonly LocationSample[],
  withAltitude = false,
  chunkSize: NonNullable<ActivitySession['uploadChunkSize']> = SYNC_CHUNK_SIZE
): ActivityChunk[] => {
  const chunks: ActivityChunk[] = [];
  for (let index = 0; index < samples.length; index += chunkSize)
    chunks.push({
      sequence: chunks.length,
      points: samples.slice(index, index + chunkSize).map((sample) => {
        const { latitude, longitude, recordedAt, accuracy, altitude, heartRateBpm } = sample;
        return {
          latitude,
          longitude,
          recordedAt,
          ...(accuracy === null ? {} : { accuracyMeters: accuracy }),
          ...(withAltitude && altitude !== null && altitude >= -1_000 && altitude <= 10_000
            ? { altitudeMeters: altitude }
            : {}),
          // Only points recorded with a strap have it, so no older run's
          // chunks change (ADR-0020 plan 6b).
          ...(typeof heartRateBpm === 'number' ? { heartRateBpm } : {}),
          // Only a fix Android marked as mock location has it, so no other
          // run's chunks change (B100).
          ...(sample.mocked === true ? { mocked: true } : {}),
          // The recorder sets it only on runs created with the marker, so
          // a part-uploaded older run's chunks don't change (B38).
          ...(sample.afterPause === true ? { afterPause: true } : {})
        };
      })
    });
  return chunks;
};

export interface SyncResult {
  session: ActivitySession;
  status?: ActivityStatus;
}

const isTerminalStatus = (status: SyncActivityStatus): boolean =>
  status === 'derived' || status === 'rejected' || status === 'deleted';

export const SYNC_PENDING_CONCURRENCY = 3;

const synchronizeBounded = async <T>(
  items: readonly T[],
  work: (item: T) => Promise<SyncResult>
) => {
  const results: SyncResult[] = Array(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      const item = items[index];
      if (item) results[index] = await work(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(SYNC_PENDING_CONCURRENCY, items.length) }, worker)
  );
  return results;
};

const settleRemoteStatus = async (
  recorder: ActivityRecorder,
  session: ActivitySession,
  status: SyncActivityStatus,
  from: ActivitySession['state']
): Promise<void> => {
  await recorder.setRemoteStatus(session.id, session.accountId, status);
  const target = isTerminalStatus(status) ? 'processed' : 'queued';
  if (from === 'syncing')
    await recorder.transition(
      session.id,
      session.accountId,
      from,
      target,
      new Date().toISOString()
    );
};

/**
 * Whether a failed create was the server refusing the run's mode, rather than
 * the network, an expired session or an outage, which are retried as always.
 * The create route answers a refused mode with 400, 403 or 404 and a missing
 * sign-in with 401 (an `AuthFailure`, retried after sign-in).
 */
export const isRunModeRefusal = (error: unknown): boolean =>
  error instanceof ApiFailure && [400, 403, 404].includes(error.status);

/**
 * Create the server's record of a run, in the mode it started with if the
 * server still accepts it, or else in its fallback mode (`runStartFallback`
 * explains when that happens). The fallback is saved locally first, so the
 * phone and the server agree on what the run was, and a retry after a lost
 * response replays the same body under the same idempotency key.
 */
const createRemote = async (
  api: MobileApiClient,
  recorder: ActivityRecorder,
  session: ActivitySession
): ReturnType<MobileApiClient['createActivity']> => {
  const create = (start: ActivitySession['runStart']) =>
    api.createActivity(
      session.movementType,
      session.id,
      session.verification,
      session.startedAt,
      start,
      session.accountId
    );
  try {
    return await create(session.runStart);
  } catch (error) {
    const fallback = session.runStart && runStartFallback(session.runStart);
    if (!fallback || !isRunModeRefusal(error)) throw error;
    await recorder.setRunStart(session.id, session.accountId, fallback.start, fallback.refused);
    return create(fallback.start);
  }
};

/**
 * Uploads in flight in this process, by run. Module-wide rather than per
 * coordinator, because the app, the history screen and the background task
 * can each hold one, and two uploads of one run must never overlap.
 */
const uploadsInFlight = new Map<string, Promise<SyncResult>>();
const uploadKey = (session: ActivitySession) => `${session.accountId}:${session.id}`;

export const createActivitySyncCoordinator = (
  api: MobileApiClient,
  recorder: ActivityRecorder
) => ({
  /**
   * Upload one run. A second call while it is uploading shares the first
   * upload instead of starting another: `syncing` is also how a run killed
   * mid-upload is found again, so the state alone can't tell the two apart.
   */
  sync(session: ActivitySession): Promise<SyncResult> {
    const key = uploadKey(session);
    const running = uploadsInFlight.get(key);
    if (running) return running;
    const upload = this.upload(session).finally(() => uploadsInFlight.delete(key));
    uploadsInFlight.set(key, upload);
    return upload;
  },
  async upload(session: ActivitySession): Promise<SyncResult> {
    if (!['queued', 'failed', 'syncing'].includes(session.state)) return { session };
    if (['rejected', 'deleted', 'derived'].includes(session.remoteStatus ?? '')) return { session };
    const now = new Date().toISOString();
    const current = async () => (await recorder.get(session.id, session.accountId)) ?? session;
    // A failed run goes back in the queue first: the recorder allows
    // failed -> queued -> syncing, not failed -> syncing. Going straight there
    // threw, so a phone with one failed upload could never retry it, and the
    // whole history refresh reported itself offline (found on a phone, M9 9.29).
    // Each step must actually happen: if the run was deleted or discarded
    // since this copy of it was read, nothing is uploaded.
    if (
      session.state === 'failed' &&
      !(await recorder.transition(session.id, session.accountId, 'failed', 'queued', now))
    )
      return { session: await current() };
    if (
      session.state !== 'syncing' &&
      !(await recorder.transition(session.id, session.accountId, 'queued', 'syncing', now))
    )
      return { session: await current() };
    try {
      const chunks = samplesToChunks(
        await recorder.samples(session.id, session.accountId),
        session.uploadsAltitude === true,
        session.uploadChunkSize
      );
      if (!chunks.length) throw new Error('No recorded samples are available to upload.');
      let remoteId = session.remoteId;
      let fresh: ActivityStatus | undefined;
      if (!remoteId) {
        // The verification was taken at the start of the run, which on an
        // offline-first client may have been days before this upload. It
        // travels with `startedAt` so the server can check it against the run
        // it belongs to rather than against the moment it happened to arrive.
        const created = await createRemote(api, recorder, session);
        remoteId = created.id;
        await recorder.setRemote(session.id, session.accountId, remoteId, created.status);
        if (created.created && created.status === 'received') fresh = created;
      }
      // Only a confirmed insert has an empty upload. On replay or restart,
      // ask what survived before sending anything again.
      const remote =
        fresh ?? (await api.recoverActivitySync(remoteId, chunks.length, session.accountId));
      if (!isKnownRemoteStatus(remote.status)) {
        await recorder.transition(
          session.id,
          session.accountId,
          'syncing',
          'queued',
          new Date().toISOString()
        );
        return { session: (await recorder.get(session.id, session.accountId))!, status: remote };
      }
      if (remote.status !== 'received') {
        await settleRemoteStatus(recorder, session, remote.status, 'syncing');
        return { session: (await recorder.get(session.id, session.accountId))!, status: remote };
      }
      if (!fresh) await recorder.setRemoteStatus(session.id, session.accountId, remote.status);
      const pending = fresh
        ? chunks.map(({ sequence }) => sequence)
        : (remote.missingSequences ?? []).filter(
            (sequence) => Number.isInteger(sequence) && sequence >= 0 && sequence < chunks.length
          );
      // Every request is bound to this run's account, not to whoever is signed
      // in when it goes out (see `ApiRequest.account`).
      for (const sequence of pending)
        await api.uploadActivityChunk(
          remoteId,
          prepareUploadChunk(chunks[sequence]!),
          session.accountId
        );
      // On resume the server already has some chunks. Only now do we need
      // their checksums. The chunks just sent already have a digest.
      if (pending.length < chunks.length) {
        for (const chunk of chunks) prepareUploadChunk(chunk);
      }
      const finalized = await api.finalizeActivity(remoteId, chunks, session.accountId);
      if (!isKnownRemoteStatus(finalized.status)) {
        await recorder.transition(
          session.id,
          session.accountId,
          'syncing',
          'queued',
          new Date().toISOString()
        );
        return { session: (await recorder.get(session.id, session.accountId))!, status: finalized };
      }
      await settleRemoteStatus(recorder, session, finalized.status, 'syncing');
      return { session: (await recorder.get(session.id, session.accountId))!, status: finalized };
    } catch (error) {
      await recorder.markSyncFailure(
        session.id,
        session.accountId,
        new Date().toISOString(),
        error instanceof Error ? error.message : 'Activity sync failed.'
      );
      return { session: (await recorder.get(session.id, session.accountId))! };
    }
  },
  async syncPending(accountId: string): Promise<SyncResult[]> {
    const pending = (await recorder.list(accountId)).filter(
      (item) =>
        ['queued', 'failed', 'syncing'].includes(item.state) &&
        !['rejected', 'deleted', 'derived'].includes(item.remoteStatus ?? '')
    );
    return synchronizeBounded(pending, (item) => this.sync(item));
  },
  async delete(session: ActivitySession): Promise<void> {
    // An upload still running may be creating this run on the server right
    // now. Deleting only the phone's copy left that upload to finish and the
    // run to live on there. So wait for it, then use the server id it saved.
    const running = uploadsInFlight.get(uploadKey(session));
    if (running) await running.catch(() => undefined);
    const latest = session.serverOnly
      ? session
      : ((await recorder.get(session.id, session.accountId)) ?? session);
    const remoteId = latest.remoteId ?? session.remoteId;
    if (remoteId) {
      try {
        await api.deleteActivity(remoteId, session.accountId);
      } catch (error) {
        // The run may already be gone if a previous delete lost its response.
        if (!(error instanceof ApiFailure && error.status === 404)) throw error;
      }
    }
    if (!session.serverOnly) await recorder.remove(session.id, session.accountId);
  },
  /** Deletes an account-scoped phone copy after its corresponding remote run. */
  async deleteRemote(accountId: string, remoteId: string): Promise<void> {
    const local = await recorder.findByRemoteId(accountId, remoteId);
    if (local) return this.delete(local);
    try {
      await api.deleteActivity(remoteId, accountId);
    } catch (error) {
      if (!(error instanceof ApiFailure && error.status === 404)) throw error;
    }
  },
  async refresh(session: ActivitySession): Promise<ActivityDetail | undefined> {
    if (!session.remoteId) return undefined;
    const status = await api.activityStatus(session.remoteId);
    if (!session.serverOnly && isKnownRemoteStatus(status.status))
      await recorder.applyRemoteStatus(session, status.status);
    return status;
  }
});
