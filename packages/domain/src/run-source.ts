/**
 * Where a run came from, and what that lets it do (ADR-0020).
 *
 * The source is stored on the run (migration 070); everything it allows is
 * decided here, on every read, so a policy change never needs a migration.
 * Pure: the API's claim route, XP and achievement reads, and the worker's
 * duplicate check all ask these functions rather than each keeping a copy.
 */

export const RUN_SOURCES = [
  'phone',
  'file',
  'health_connect',
  'apple_health',
  'garmin',
  'polar',
  'coros',
  'suunto',
  'wahoo'
] as const;
export type RunSource = (typeof RUN_SOURCES)[number];

export const isRunSource = (value: unknown): value is RunSource =>
  typeof value === 'string' && (RUN_SOURCES as readonly string[]).includes(value);

/** Recorded by the phone app, synced by a platform or brand, or a file anyone could write. */
export type RunTrust = 'recorded' | 'synced' | 'file';

export const runTrustFor = (source: RunSource): RunTrust =>
  source === 'phone' ? 'recorded' : source === 'file' ? 'file' : 'synced';

/** A synced run may claim only if it reached us this soon after it ended. */
export const SYNCED_CLAIM_WINDOW_MS = 72 * 60 * 60 * 1_000;

/**
 * The largest run file the import takes. A FIT file of a 16-hour run at one
 * point a second is about 2 MiB; GPX is wordier. The app checks it before
 * sending, so a runner reads why rather than a refused upload. Kept here, not
 * in contracts: the app may only import types from contracts, since loading
 * TypeBox breaks its bundle at startup.
 */
export const MAX_RUN_FILE_BYTES = 10 * 1_048_576;

export interface RunSourceRules {
  /** Claims and Ghost Races, which put the runner's name on the shared map. */
  readonly canClaim: boolean;
  /** Quests, which are completed by a run started in quest mode. */
  readonly canQuest: boolean;
  /** Lifetime achievements, which a file of old runs could otherwise buy. */
  readonly countsForAchievements: boolean;
  /**
   * XP from validated active minutes counts only in the week the run happened.
   * Phone runs are uploaded as they finish; an import can be months old.
   */
  readonly xpOnlyInItsOwnWeek: boolean;
}

export const runSourceRules = (source: RunSource): RunSourceRules => {
  const trust = runTrustFor(source);
  return {
    canClaim: trust !== 'file',
    canQuest: trust !== 'file',
    countsForAchievements: trust !== 'file',
    xpOnlyInItsOwnWeek: trust !== 'recorded'
  };
};

export type SourceClaimRefusal = 'imported_file' | 'synced_too_late' | 'synced_ends_later';

/**
 * How far past its arrival a synced run may say it ended: a watch's clock a
 * little ahead of ours. Any more and the run's times can't be trusted, and
 * without this a future end made the 72-hour gap negative, so it passed.
 */
export const SYNCED_CLOCK_SKEW_MS = 10 * 60 * 1_000;

/**
 * Why a run can't claim because of where it came from, or nothing if it can.
 * The rest of the claim rules (season, shape, holder) still apply after this.
 */
export const sourceClaimRefusal = (
  source: RunSource,
  run: { endedAt?: Date | undefined; receivedAt?: Date | undefined }
): SourceClaimRefusal | undefined => {
  const trust = runTrustFor(source);
  if (trust === 'file') return 'imported_file';
  if (trust === 'synced') {
    // Without both times the window can't be checked, which is itself a reason to refuse.
    if (!run.endedAt || !run.receivedAt) return 'synced_too_late';
    const gap = run.receivedAt.getTime() - run.endedAt.getTime();
    if (gap < -SYNCED_CLOCK_SKEW_MS) return 'synced_ends_later';
    if (gap > SYNCED_CLAIM_WINDOW_MS) return 'synced_too_late';
  }
  return undefined;
};

export interface TimedRun {
  readonly id: string;
  readonly source: RunSource;
  readonly startedAt: Date;
  readonly endedAt: Date;
  /** A run that already claimed is never the copy that gives way. */
  readonly claimed?: boolean;
}

/** Two runs are one when they overlap by more than half of the shorter one. */
export const sameRun = (a: TimedRun, b: TimedRun): boolean => {
  const overlap =
    Math.min(a.endedAt.getTime(), b.endedAt.getTime()) -
    Math.max(a.startedAt.getTime(), b.startedAt.getTime());
  if (overlap <= 0) return false;
  const shorter = Math.min(
    a.endedAt.getTime() - a.startedAt.getTime(),
    b.endedAt.getTime() - b.startedAt.getTime()
  );
  // Two zero-length runs at the same instant are the same run.
  return shorter <= 0 ? true : overlap > shorter / 2;
};

const rank: Record<RunTrust, number> = { recorded: 3, synced: 2, file: 1 };

/**
 * What to do with a run that has just been derived, given the account's other
 * runs. The first copy to arrive stays unless the newcomer is more trusted and
 * the older copy hasn't claimed: a phone run beats a file of the same run, but
 * two copies of equal standing keep the first, so nothing flips back and forth.
 */
export type DuplicateDecision =
  | { readonly keep: 'new' }
  | { readonly keep: 'existing'; readonly duplicateOf: string }
  | { readonly keep: 'new'; readonly replaces: readonly string[] };

export const duplicateDecision = (
  newcomer: TimedRun,
  others: readonly TimedRun[]
): DuplicateDecision => {
  const copies = others.filter((other) => other.id !== newcomer.id && sameRun(newcomer, other));
  if (copies.length === 0) return { keep: 'new' };
  const newRank = rank[runTrustFor(newcomer.source)];
  const standing = copies.find((copy) => copy.claimed || rank[runTrustFor(copy.source)] >= newRank);
  if (standing) return { keep: 'existing', duplicateOf: standing.id };
  return { keep: 'new', replaces: copies.map((copy) => copy.id) };
};
