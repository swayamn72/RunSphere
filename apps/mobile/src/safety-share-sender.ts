import type {
  SafetyShareResponse,
  SafetyShareUpdateRequest,
  SafetyShareUpdateResponse
} from '@runsphere/contracts';
import { ApiFailure } from './api-client';
import {
  SAFETY_STALE_MS,
  retryAfterFailure,
  safetyShareStatus,
  shouldSendSample,
  tileKey,
  usableForShare,
  type DeliveryState,
  type Retry,
  type SafetyShareStatus,
  type SampleForShare
} from './safety-share-sender-model';

export interface SafetyShareSenderApi {
  /** Undefined means this phone did not reserve any sharing for this run. */
  listActiveSafetyShares(
    accountId: string,
    recordingId: string
  ): Promise<readonly SafetyShareResponse[] | undefined>;
  sendSafetyShareUpdate(
    id: string,
    update: SafetyShareUpdateRequest,
    accountId: string
  ): Promise<SafetyShareUpdateResponse>;
}

export interface SafetyShareSender {
  refresh(recordingId: string, accountId: string): Promise<void>;
  /** The recorder's heartbeat lets retries run even when GPS is quiet. */
  tick(recordingId: string, accountId: string): void;
  status(recordingId: string, accountId: string): SafetyShareStatus | undefined;
  pause(recordingId: string, accountId: string): void;
  end(recordingId: string, accountId: string): void;
  observe(sample: SampleForShare): void;
  /** Callbacks are valid only until pause, finish or sign-out. */
  observer(): (sample: SampleForShare) => void;
  clear(): void;
  /** Wait for current requests, without advancing any retry clocks. For tests. */
  settled(): Promise<void>;
}

interface ShareState {
  readonly id: string;
  readonly expiresAtMs: number;
  readonly tileSizeMeters: number;
  delivery: DeliveryState;
  checkActive?: boolean;
  inFlight?: Promise<void> | undefined;
}

export const createSafetyShareSender = (
  api: SafetyShareSenderApi,
  now: () => number = Date.now
): SafetyShareSender => {
  let shares = new Map<string, ShareState>();
  let current: { recordingId: string; accountId: string; startedAt: number } | undefined;
  let epoch = 0;
  let paused = false;
  let reserved = false;
  let refreshing: Promise<void> | undefined;
  let discoveryRetry: Retry | undefined;
  // One usable position in memory for all contacts. No offline route queue.
  let latest: SampleForShare | undefined;

  const matches = (recordingId: string, accountId: string) =>
    current?.recordingId === recordingId && current.accountId === accountId;

  const suspend = () => {
    epoch++;
    paused = true;
    latest = undefined;
    refreshing = undefined;
    discoveryRetry = undefined;
    for (const share of shares.values()) {
      share.inFlight = undefined;
      share.delivery = { ...share.delivery, retry: undefined };
    }
  };

  const clear = () => {
    suspend();
    shares.clear();
    current = undefined;
    reserved = false;
  };

  const refresh = (): Promise<void> => {
    if (!current || paused) return Promise.resolve();
    if (refreshing) return refreshing;
    const { recordingId, accountId } = current;
    const started = epoch;
    refreshing = api
      .listActiveSafetyShares(accountId, recordingId)
      .then((found) => {
        if (started !== epoch) return;
        reserved = found !== undefined;
        discoveryRetry = undefined;
        const next = new Map<string, ShareState>();
        for (const share of found ?? []) {
          if (share.recordingId !== recordingId || share.status !== 'active') continue;
          const expiresAtMs = Date.parse(share.expiresAt);
          if (!(expiresAtMs > now())) continue;
          const kept = shares.get(share.id);
          if (kept) kept.checkActive = false;
          next.set(
            share.id,
            kept ?? {
              id: share.id,
              expiresAtMs,
              tileSizeMeters: share.tileSizeMeters,
              delivery: {}
            }
          );
        }
        shares = next;
        if (!shares.size) latest = undefined;
        sendDue();
      })
      .catch(() => {
        // A successful lookup earlier in the run says nothing about this one.
        if (started === epoch) discoveryRetry = retryAfterFailure(now(), discoveryRetry);
      })
      .finally(() => {
        if (started === epoch) refreshing = undefined;
      });
    return refreshing;
  };

  const flush = (share: ShareState, sample: SampleForShare, at: number) => {
    if (!current || paused || share.inFlight || share.checkActive) return;
    const { delivery } = share;
    if (delivery.retry && at < delivery.retry.at) return;
    if (!shouldSendSample(delivery, sample, share.tileSizeMeters)) return;
    const started = epoch;
    const valid = () => started === epoch && shares.get(share.id) === share;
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
      .then(({ outcome }) => {
        if (!valid()) return;
        share.delivery = {
          ...delivery,
          retry: undefined,
          lastSentAtMs: Date.parse(sample.recordedAt),
          lastTile: tileKey(sample.latitude, sample.longitude, share.tileSizeMeters),
          hidden: outcome === 'private-zone',
          ...(outcome === 'queued' ? { lastQueuedAtMs: now() } : {})
        };
      })
      .catch((error: unknown) => {
        if (!valid()) return;
        share.delivery = { ...delivery, retry: retryAfterFailure(now(), delivery.retry) };
        if (error instanceof ApiFailure && error.status === 404) {
          // Do not send to this contact again until a lookup confirms it.
          share.checkActive = true;
          if (!discoveryRetry) void refresh();
        }
      })
      .finally(() => {
        if (!valid()) return;
        share.inFlight = undefined;
        // A newer fix might already be due, e.g. after crossing a tile boundary.
        if (latest && latest !== sample) sendDue();
      });
  };

  function sendDue() {
    const at = now();
    if (latest && at - Date.parse(latest.recordedAt) >= SAFETY_STALE_MS) latest = undefined;
    for (const share of shares.values()) {
      if (share.expiresAtMs <= at) shares.delete(share.id);
      else if (latest) flush(share, latest, at);
    }
    if (!shares.size && !refreshing && !discoveryRetry) latest = undefined;
  }

  const tick = () => {
    if (!current || paused) return;
    if (discoveryRetry && now() >= discoveryRetry.at) void refresh();
    sendDue();
  };

  const observe = (sample: SampleForShare, started: number) => {
    if (!current || paused || started !== epoch) return;
    if (
      usableForShare(sample) &&
      (!latest || Date.parse(sample.recordedAt) > Date.parse(latest.recordedAt))
    ) {
      latest = sample;
    }
    tick();
  };

  return {
    refresh(recordingId, accountId) {
      if (!matches(recordingId, accountId)) {
        clear();
        current = { recordingId, accountId, startedAt: now() };
      }
      paused = false;
      return refresh();
    },
    tick(recordingId, accountId) {
      if (matches(recordingId, accountId)) tick();
    },
    status(recordingId, accountId) {
      if (!current || !matches(recordingId, accountId) || (!reserved && !discoveryRetry))
        return undefined;
      const at = now();
      const active = [...shares.values()].filter((share) => share.expiresAtMs > at);
      return safetyShareStatus(
        active.map((share) => share.delivery),
        Boolean(discoveryRetry),
        current.startedAt,
        at
      );
    },
    pause(recordingId, accountId) {
      if (matches(recordingId, accountId) && !paused) suspend();
    },
    end(recordingId, accountId) {
      if (matches(recordingId, accountId)) clear();
    },
    observe(sample) {
      observe(sample, epoch);
    },
    observer() {
      const started = epoch;
      return (sample) => observe(sample, started);
    },
    clear,
    async settled() {
      // A send can start a lookup or vice versa.
      while (refreshing || [...shares.values()].some((s) => s.inFlight)) {
        await Promise.all([refreshing, ...[...shares.values()].map((s) => s.inFlight)]);
      }
    }
  };
};
