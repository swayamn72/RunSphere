import { ApiFailure, type MobileApiClient, prepareUploadChunk } from './api-client';
import { AuthFailure } from './auth-failure';
import {
  syncedRunChunks,
  type HealthConnectRoute,
  type HealthConnectSession,
  type HealthConnectSource
} from './health-connect-model';

/**
 * Sending runs a watch put into Health Connect to TURFR (ADR-0020 step 4c).
 *
 * Health Connect's permission belongs to the phone, not the TURFR account, so
 * whether to sync is this account's own choice (an iPhone's Apple Health
 * uses the same record: a phone only ever has one of the two), kept on the phone under its
 * id and cleared when it signs out. Each run goes through the normal upload
 * (create, chunks, finalize) marked with its source; the server dedupes by
 * the source's id, so sending one twice never makes two runs.
 */

export interface HealthConnectState {
  readonly connected: boolean;
  /**
   * How far syncing has got, which sets the next window. Earlier than the last
   * sync while a run waits for its route; absent until Apple Health shows a run.
   */
  readonly lastSyncedAt?: string;
  /** When a sync last got through, even with no runs. For showing only, never the window. */
  readonly lastCheckedAt?: string;
  /** Health Connect ids already settled (sent, or never sendable), still in the window. */
  readonly settled: readonly string[];
}

export interface SyncStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const stateKey = (accountId: string) => `turfr.health-connect.v1.${accountId}`;

const DISCONNECTED: HealthConnectState = { connected: false, settled: [] };

// Clearing detaches this account's work. Old callbacks keep the object marked
// for cleanup, even if the same account has since connected again.
interface AccountWork {
  readonly accountId: string;
  sync?: Promise<SyncSummary>;
  /** The runner's tap, running or waiting for a quiet sync. More taps share it. */
  asking?: Promise<SyncSummary>;
  writes: Promise<void>;
  clearing?: Promise<void>;
  disconnecting?: boolean;
}

const accounts = new Map<string, AccountWork>();
const workFor = (id: string): AccountWork => {
  const current = accounts.get(id);
  if (current) return current;
  const work = { accountId: id, writes: Promise.resolve() };
  accounts.set(id, work);
  return work;
};

const requireCurrent = (work: AccountWork) => {
  if (work.clearing) throw new AuthFailure('session-changed');
};

// Disconnect drains the existing sync before a requested deletion, but it
// cannot accept a new connection or a second disconnect during that wait.
const requireOpen = (work: AccountWork) => {
  if (work.clearing || work.disconnecting) throw new AuthFailure('session-changed');
};

export const loadHealthConnectState = async (
  store: SyncStore,
  accountId: string
): Promise<HealthConnectState> => {
  try {
    const raw = await store.getItemAsync(stateKey(accountId));
    if (!raw) return DISCONNECTED;
    const parsed = JSON.parse(raw) as Partial<HealthConnectState>;
    // Older installs kept only the cursor, the best answer until the next sync.
    const checked = parsed.lastCheckedAt ?? parsed.lastSyncedAt;
    return {
      connected: parsed.connected === true,
      ...(typeof parsed.lastSyncedAt === 'string' ? { lastSyncedAt: parsed.lastSyncedAt } : {}),
      ...(typeof checked === 'string' ? { lastCheckedAt: checked } : {}),
      settled: Array.isArray(parsed.settled)
        ? parsed.settled.filter((id): id is string => typeof id === 'string')
        : []
    };
  } catch {
    return DISCONNECTED;
  }
};

export const saveHealthConnectState = (
  store: SyncStore,
  accountId: string,
  state: HealthConnectState
): Promise<void> => saveState(store, workFor(accountId), state);

// Async callers must save through the same work object they started with.
const saveState = (
  store: SyncStore,
  work: AccountWork,
  state: HealthConnectState
): Promise<void> => {
  // A native write already in progress cannot be cancelled. Order removal
  // after it even if the write fails, and still report failures to the caller.
  const write = work.writes.then(() => {
    requireCurrent(work);
    return store.setItemAsync(stateKey(work.accountId), JSON.stringify(state));
  });
  work.writes = write.catch(() => undefined);
  return write;
};

/** Invalidate reads, prompts and uploads now. Only pending local writes delay cleanup. */
export const clearHealthConnectState = (store: SyncStore, accountId: string): Promise<void> => {
  const work = workFor(accountId);
  const key = stateKey(accountId);
  work.clearing ??= work.writes
    .then(async () => {
      try {
        await store.deleteItemAsync(key);
      } catch {
        // If removal fails, replace consent and run IDs with an explicit opt-out.
        await store.setItemAsync(key, JSON.stringify(DISCONNECTED));
      }
    })
    .finally(() => {
      if (accounts.get(accountId) === work) accounts.delete(accountId);
    });
  return work.clearing;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * How far back the first sync reads. Health Connect lets an app read 30 days
 * before it was first allowed without a separate history permission, and a
 * claim needs a run that arrives within 3 days anyway.
 */
export const FIRST_SYNC_DAYS = 30;
/** Watch apps can write a run into Health Connect hours late, so each sync looks back this far. */
export const SYNC_OVERLAP_MS = 3 * DAY_MS;

export const syncWindow = (state: HealthConnectState, now: Date): { from: Date; to: Date } => {
  const earliest = now.getTime() - FIRST_SYNC_DAYS * DAY_MS;
  const last = state.lastSyncedAt ? Date.parse(state.lastSyncedAt) : Number.NaN;
  const from = Number.isNaN(last) ? earliest : Math.max(earliest, last - SYNC_OVERLAP_MS);
  return { from: new Date(from), to: now };
};

/**
 * What to record as synced. A run still waiting for its route isn't in yet,
 * so the next window must still reach it: the record stays early enough that
 * `syncWindow` starts at the oldest such run, or the runner taps to allow a
 * route for a run the next sync no longer reads. The 30-day limit still holds.
 */
export const syncedThrough = (
  now: Date,
  waiting: readonly Pick<HealthConnectSession, 'startTime'>[]
): string => {
  const starts = waiting.map((session) => Date.parse(session.startTime)).filter(Number.isFinite);
  if (starts.length === 0) return now.toISOString();
  return new Date(Math.min(now.getTime(), Math.min(...starts) + SYNC_OVERLAP_MS)).toISOString();
};

export interface SyncSummary {
  /** New runs sent (or a part-sent one finished). */
  readonly added: number;
  /** Runs Android wants the runner to allow the route for, one by one. */
  readonly needRoute: readonly HealthConnectSession[];
  /** Runs that can't come in: treadmill, no route, or refused. */
  readonly skipped: number;
  /**
   * Why it stopped early, if it did: no connection or signed out (the rest go
   * next time), or Health Connect access was turned off in Android's settings.
   */
  readonly stopped?: 'offline' | 'no-access';
}

const PERMANENT = new Set([400, 404, 409, 413, 422]);

const sourceKind = (source: HealthConnectSource) => source.kind ?? 'health_connect';

type SyncApi = Pick<
  MobileApiClient,
  'createSyncedActivity' | 'uploadActivityChunk' | 'finalizeActivity'
>;

/** One run up to the server. True when it's there now, or never can be. */
const sendRun = async (
  api: SyncApi,
  source: HealthConnectSource,
  session: HealthConnectSession,
  points: Extract<HealthConnectRoute, { kind: 'route' }>['points'],
  withHeartRate: boolean,
  /** Every request goes only as this account, whoever signs in meanwhile. */
  work: AccountWork
): Promise<'added' | 'already'> => {
  const { accountId } = work;
  const heartRate = withHeartRate
    ? await source.heartRate(new Date(session.startTime), new Date(session.endTime))
    : [];
  requireCurrent(work);
  const chunks = syncedRunChunks(points, heartRate);
  const kind = sourceKind(source);
  const created = await api.createSyncedActivity(
    {
      source: kind,
      sourceActivityId: session.id,
      startedAt: new Date(session.startTime).toISOString(),
      ...(session.device ? { sourceDevice: session.device } : {})
    },
    `${kind === 'apple_health' ? 'ah' : 'hc'}:${session.id}`.slice(0, 128),
    accountId
  );
  // Anything past `received` is already in, or deleted by the runner.
  if (created.status !== 'received') return 'already';
  for (const chunk of chunks) {
    requireCurrent(work);
    await api.uploadActivityChunk(created.id, prepareUploadChunk(chunk), accountId);
  }
  requireCurrent(work);
  await api.finalizeActivity(created.id, chunks, accountId);
  return 'added';
};

export interface SyncOptions {
  readonly api: SyncApi;
  readonly source: HealthConnectSource;
  readonly store: SyncStore;
  readonly accountId: string;
  readonly now?: Date;
  /** From a tap on "Sync now": Android may ask about a run's route. */
  readonly askForRoutes?: boolean;
}

/**
 * Sends this account's new Health Connect runs. One sync at a time per
 * account: opening the app and tapping "Sync now" share it. A tap that joins a
 * quiet sync still gets to ask about routes once that one is done.
 */
export const syncHealthConnect = (options: SyncOptions): Promise<SyncSummary> => {
  const work = workFor(options.accountId);
  if (work.clearing || work.disconnecting) return Promise.resolve(NOTHING);
  if (!options.askForRoutes) return startSync(options, work);
  work.asking ??= (
    work.sync ? askAfter(work.sync, options, work) : startSync(options, work)
  ).finally(() => {
    delete work.asking;
  });
  return work.asking;
};

/** Syncs again only if the quiet sync left a route to ask about; its runs are settled by then. */
const askAfter = async (
  quiet: Promise<SyncSummary>,
  options: SyncOptions,
  work: AccountWork
): Promise<SyncSummary> => {
  const before = await quiet;
  if (work.clearing) return NOTHING;
  if (work.disconnecting || before.stopped || before.needRoute.length === 0) return before;
  const after = await startSync(options, work);
  if (work.clearing) return NOTHING;
  return {
    ...after,
    added: before.added + after.added,
    skipped: before.skipped + after.skipped
  };
};

const startSync = (options: SyncOptions, work: AccountWork): Promise<SyncSummary> => {
  work.sync ??= runSync(options, work)
    .catch((error: unknown) => {
      if (work.clearing) return NOTHING;
      throw error;
    })
    .finally(() => {
      delete work.sync;
    });
  return work.sync;
};

const NOTHING: SyncSummary = { added: 0, needRoute: [], skipped: 0 };

const runSync = async (
  { api, source, store, accountId, now = new Date(), askForRoutes = false }: SyncOptions,
  work: AccountWork
): Promise<SyncSummary> => {
  const state = await loadHealthConnectState(store, accountId);
  if (work.clearing || !state.connected || (await source.availability()) !== 'available')
    return NOTHING;
  requireCurrent(work);
  const access = await source.grantedAccess();
  requireCurrent(work);
  if (!access.exercise) return { ...NOTHING, stopped: 'no-access' };
  const { from, to } = syncWindow(state, now);
  const sessions = await source.runningSessions(from, to);
  requireCurrent(work);
  const settled = new Set(state.settled);
  const needRoute: HealthConnectSession[] = [];
  // Runs the next window must still reach: Android's asks, and Apple's late routes.
  const waiting: HealthConnectSession[] = [];
  let added = 0;
  let skipped = 0;
  let stopped = false;
  for (const session of sessions) {
    if (settled.has(session.id)) continue;
    let route = session.route;
    if (route.kind === 'later') {
      route = await source.requestRoute(session.id).catch(() => ({ kind: 'none' as const }));
      requireCurrent(work);
      // A watch can send the route after the run, and Apple doesn't say when
      // routes were refused, so this run is looked at again for up to 30 days.
      if (!session.treadmill && (route.kind !== 'route' || route.points.length < 2)) {
        waiting.push(session);
        skipped += 1;
        continue;
      }
    }
    if (route.kind === 'ask' && askForRoutes) {
      route = await source.requestRoute(session.id);
      requireCurrent(work);
    }
    if (route.kind === 'ask') {
      needRoute.push(session);
      waiting.push(session);
      continue;
    }
    // ADR-0020: a run with no route can't go through the GPS checks yet.
    if (session.treadmill || route.kind !== 'route' || route.points.length < 2) {
      settled.add(session.id);
      skipped += 1;
      continue;
    }
    try {
      if ((await sendRun(api, source, session, route.points, access.heartRate, work)) === 'added')
        added += 1;
      requireCurrent(work);
      settled.add(session.id);
    } catch (error) {
      if (work.clearing) return NOTHING;
      if (error instanceof ApiFailure && PERMANENT.has(error.status)) {
        settled.add(session.id);
        skipped += 1;
        continue;
      }
      stopped = true;
      break;
    }
  }
  // Keep only ids the next window can still see, so the list stays short.
  const seen = new Set(sessions.map((session) => session.id));
  // Apple answers a refused read with no runs, not an error. Until a first run
  // is seen, keep reading 30 days so access allowed later still finds them.
  const nothingYet =
    sourceKind(source) === 'apple_health' && !state.lastSyncedAt && sessions.length === 0;
  const synced = stopped || nothingYet ? state.lastSyncedAt : syncedThrough(now, waiting);
  const checked = stopped ? state.lastCheckedAt : now.toISOString();
  await saveState(store, work, {
    connected: true,
    ...(synced ? { lastSyncedAt: synced } : {}),
    ...(checked ? { lastCheckedAt: checked } : {}),
    settled: [...settled].filter((id) => seen.has(id))
  });
  if (work.clearing) return NOTHING;
  return { added, needRoute, skipped, ...(stopped ? { stopped: 'offline' as const } : {}) };
};

export type ConnectOutcome = 'connected' | 'not-allowed' | 'unavailable' | 'needs-update';

/**
 * Asks Android for access (its own sheet), and on a yes remembers that this
 * account syncs from Health Connect on this phone. Only from a tap on
 * "Connect" (ADR-0020 decision 7).
 */
export const connectHealthConnect = async ({
  source,
  store,
  accountId
}: Pick<SyncOptions, 'source' | 'store' | 'accountId'>): Promise<ConnectOutcome> => {
  const work = workFor(accountId);
  requireOpen(work);
  const availability = await source.availability();
  requireOpen(work);
  if (availability !== 'available') return availability;
  const access = await source.requestAccess();
  requireOpen(work);
  if (!access.exercise) return 'not-allowed';
  await saveState(store, work, { connected: true, settled: [] });
  requireOpen(work);
  return 'connected';
};

/** What happens to the runs Health Connect already added, the runner's choice (ADR-0020 decision 7). */
export type DisconnectRuns = 'keep' | 'delete';

export interface DisconnectOptions extends Pick<SyncOptions, 'source' | 'store' | 'accountId'> {
  readonly api: Pick<MobileApiClient, 'deleteRunsFromSource'>;
  readonly runs: DisconnectRuns;
}

/**
 * Stops syncing: hands back Android's permissions and forgets this account's
 * choice, keeping or deleting the runs already added, as the runner chose.
 *
 * Deleting happens first and on the server: if it fails (offline), this
 * throws and the account stays connected, so the runner can try again rather
 * than land on "Connect" with runs they wanted gone. A sync already running
 * is let finish first, and none starts meanwhile, so no run arrives after the
 * delete and nothing marks the account connected again after the clear.
 * Answers how many runs were deleted.
 */
export const disconnectHealthConnect = async ({
  api,
  source,
  store,
  accountId,
  runs
}: DisconnectOptions): Promise<number> => {
  const work = workFor(accountId);
  requireOpen(work);
  work.disconnecting = true;
  try {
    await work.sync?.catch(() => undefined);
    requireCurrent(work);
    const deleted =
      runs === 'delete'
        ? (await api.deleteRunsFromSource(sourceKind(source), accountId)).deleted
        : 0;
    requireCurrent(work);
    await source.disconnect().catch(() => undefined);
    requireCurrent(work);
    await clearHealthConnectState(store, accountId);
    return deleted;
  } finally {
    work.disconnecting = false;
  }
};

/** For tests only. */
export const resetHealthConnectSync = () => {
  accounts.clear();
};
