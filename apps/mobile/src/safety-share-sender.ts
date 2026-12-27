import type { SafetyShareResponse, SafetyShareUpdateRequest } from '@runsphere/contracts';
import { ApiFailure } from './api-client';
import {
  shouldSendSample,
  tileKey,
  type SampleForShare,
  type SentState
} from './safety-share-sender-model';

/**
 * Sends a recording run's position to the runner's active safety shares
 * (review, 2026-12-07: the server took updates, but nothing ever sent one).
 *
 * The share list comes from the server (`GET /v1/safety-shares/active`), read
 * when a run starts, so a share started on Safety and left behind still gets
 * updates. Sending follows `shouldSendSample`. Offline, only the newest
 * position waits; it goes with the next fix once a request gets through.
 *
 * A 404 can mean the share ended, or that a retried update had already landed
 * (the server answers a duplicate the same way), so it re-reads the list
 * rather than dropping the share on the spot.
 */
export interface SafetyShareSenderApi {
  listActiveSafetyShares(accountId: string): Promise<readonly SafetyShareResponse[]>;
  sendSafetyShareUpdate(
    id: string,
    update: SafetyShareUpdateRequest,
    accountId: string
  ): Promise<void>;
}

export interface SafetyShareSender {
  /** A different recording invalidates every callback and cached share. */
  refresh(recordingId: string, accountId: string): Promise<void>;
  end(recordingId: string, accountId: string): void;
  /** A new fix from the recording run. Never throws; sending happens in the background. */
  observe(sample: SampleForShare): void;
  /** Captures this recording's account epoch; callbacks from an old run are ignored. */
  observer(): (sample: SampleForShare) => void;
  /** Forget every share, on sign-out; the next run reads the list again. */
  clear(): void;
  /** Resolves once nothing is being sent. For tests. */
  settled(): Promise<void>;
}

interface ShareState extends SentState {
  readonly id: string;
  readonly expiresAtMs: number;
  readonly tileSizeMeters: number;
  pending?: SampleForShare | undefined;
  inFlight?: Promise<void> | undefined;
}

export const createSafetyShareSender = (
  api: SafetyShareSenderApi,
  now: () => number = Date.now
): SafetyShareSender => {
  let shares = new Map<string, ShareState>();
  let current: { recordingId: string; accountId: string } | undefined;
  let refreshing: Promise<void> | undefined;
  // Increments on sign-out so an old account's in-flight list cannot publish
  // into the new account after its request finally returns.
  let epoch = 0;
  // Starting a run offline used to leave this list empty forever. Retry only
  // discovery until one successful response; normal 404 refreshes keep their
  // existing best-effort behavior.
  let discovered = false;
  let nextDiscoveryAtMs = 0;
  let discoveryDelayMs = 5_000;
  const maxDiscoveryDelayMs = 60_000;
  let discoverySample: SampleForShare | undefined;

  const refresh = (): Promise<void> => {
    if (!current) return Promise.resolve();
    const { recordingId, accountId } = current;
    if (refreshing) return refreshing;
    const refreshEpoch = epoch;
    const task = api
      .listActiveSafetyShares(accountId)
      .then((found) => {
        if (refreshEpoch !== epoch) return;
        const next = new Map<string, ShareState>();
        for (const share of found) {
          if (share.recordingId !== recordingId || share.status !== 'active') continue;
          const kept = shares.get(share.id);
          next.set(
            share.id,
            kept ?? {
              id: share.id,
              expiresAtMs: Date.parse(share.expiresAt),
              tileSizeMeters: share.tileSizeMeters
            }
          );
        }
        shares = next;
        discovered = true;
        discoveryDelayMs = 5_000;
        // The GPS fix that retried discovery is still the runner's newest
        // position. Deliver it now instead of waiting for another fix.
        if (discoverySample) {
          const sample = discoverySample;
          discoverySample = undefined;
          const at = now();
          for (const share of shares.values()) {
            if (share.expiresAtMs <= at) {
              shares.delete(share.id);
              continue;
            }
            if (!shouldSendSample(share, sample, share.tileSizeMeters)) continue;
            share.pending = sample;
            flush(share);
          }
        }
      })
      .catch(() => {
        if (refreshEpoch !== epoch) return;
        if (!discovered) {
          nextDiscoveryAtMs = now() + discoveryDelayMs;
          discoveryDelayMs = Math.min(discoveryDelayMs * 2, maxDiscoveryDelayMs);
        }
      })
      .finally(() => {
        if (refreshEpoch === epoch && refreshing === task) refreshing = undefined;
      });
    refreshing = task;
    return task;
  };

  const flush = (share: ShareState) => {
    if (!current || share.inFlight || !share.pending) return;
    const sample = share.pending;
    const sendEpoch = epoch;
    share.pending = undefined;
    share.inFlight = api
      .sendSafetyShareUpdate(
        share.id,
        {
          recordingId: current.recordingId,
          latitude: sample.latitude,
          longitude: sample.longitude,
          observedAt: sample.recordedAt
        },
        current.accountId
      )
      .then(() => {
        Object.assign(share, {
          lastSentAtMs: Date.parse(sample.recordedAt),
          lastTile: tileKey(sample.latitude, sample.longitude, share.tileSizeMeters)
        });
      })
      .catch((error: unknown) => {
        if (error instanceof ApiFailure && error.status === 404) {
          if (sendEpoch === epoch) void refresh();
          return;
        }
        // Offline or a server hiccup: keep this one unless a newer fix is waiting.
        share.pending ??= sample;
      })
      .finally(() => {
        share.inFlight = undefined;
      });
  };

  const observe = (sample: SampleForShare, observerEpoch: number) => {
    if (!current || observerEpoch !== epoch) return;
    const at = now();
    if (!discovered) {
      discoverySample = sample;
      if (at >= nextDiscoveryAtMs) void refresh();
    }
    for (const share of [...shares.values()]) {
      if (share.expiresAtMs <= at) {
        shares.delete(share.id);
        continue;
      }
      if (!shouldSendSample(share, sample, share.tileSizeMeters)) continue;
      share.pending = sample;
      flush(share);
    }
  };

  return {
    refresh(recordingId, accountId) {
      if (current?.recordingId !== recordingId || current.accountId !== accountId) {
        this.clear();
        current = { recordingId, accountId };
        nextDiscoveryAtMs = 0;
      }
      return refresh();
    },
    end(recordingId, accountId) {
      if (current?.recordingId === recordingId && current.accountId === accountId) this.clear();
    },
    observe(sample) {
      observe(sample, epoch);
    },
    observer() {
      const observerEpoch = epoch;
      return (sample) => observe(sample, observerEpoch);
    },
    clear() {
      current = undefined;
      epoch += 1;
      // Do not make a new account share the old account's pending list.
      refreshing = undefined;
      shares = new Map();
      discovered = false;
      // Ignore stray delivery callbacks after sign-out. The next recording
      // explicitly calls refresh(), and a failed refresh arms its retry clock.
      nextDiscoveryAtMs = Number.POSITIVE_INFINITY;
      discoveryDelayMs = 5_000;
      discoverySample = undefined;
    },
    async settled() {
      await refreshing;
      await Promise.all([...shares.values()].map((share) => share.inFlight));
    }
  };
};
