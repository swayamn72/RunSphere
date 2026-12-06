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
  listActiveSafetyShares(): Promise<readonly SafetyShareResponse[]>;
  sendSafetyShareUpdate(id: string, update: SafetyShareUpdateRequest): Promise<void>;
}

export interface SafetyShareSender {
  /** Re-read which shares are running. Keeps the last list if this fails. */
  refresh(): Promise<void>;
  /** A new fix from the recording run. Never throws; sending happens in the background. */
  observe(sample: SampleForShare): void;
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
  let refreshing: Promise<void> | undefined;

  const refresh = (): Promise<void> => {
    refreshing ??= api
      .listActiveSafetyShares()
      .then((found) => {
        const next = new Map<string, ShareState>();
        for (const share of found) {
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
      })
      .catch(() => undefined)
      .finally(() => {
        refreshing = undefined;
      });
    return refreshing;
  };

  const flush = (share: ShareState) => {
    if (share.inFlight || !share.pending) return;
    const sample = share.pending;
    share.pending = undefined;
    share.inFlight = api
      .sendSafetyShareUpdate(share.id, {
        latitude: sample.latitude,
        longitude: sample.longitude,
        observedAt: sample.recordedAt
      })
      .then(() => {
        Object.assign(share, {
          lastSentAtMs: Date.parse(sample.recordedAt),
          lastTile: tileKey(sample.latitude, sample.longitude, share.tileSizeMeters)
        });
      })
      .catch((error: unknown) => {
        if (error instanceof ApiFailure && error.status === 404) {
          void refresh();
          return;
        }
        // Offline or a server hiccup: keep this one unless a newer fix is waiting.
        share.pending ??= sample;
      })
      .finally(() => {
        share.inFlight = undefined;
      });
  };

  return {
    refresh,
    observe(sample) {
      const at = now();
      for (const share of [...shares.values()]) {
        if (share.expiresAtMs <= at) {
          shares.delete(share.id);
          continue;
        }
        if (!shouldSendSample(share, sample, share.tileSizeMeters)) continue;
        share.pending = sample;
        flush(share);
      }
    },
    clear() {
      shares = new Map();
    },
    async settled() {
      await refreshing;
      await Promise.all([...shares.values()].map((share) => share.inFlight));
    }
  };
};
