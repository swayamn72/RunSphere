import type { ActivityImportResponse, ActivitySource } from '@runsphere/contracts';
import { MAX_RUN_FILE_BYTES, runSourceRules } from '@runsphere/domain';
import { failureMessage } from '../failure-copy';
import type { HudMode } from './run-mode-hud-model';

/**
 * Adding a run from a GPX, TCX or FIT file, and saying where a run came from
 * (ADR-0020). The picker itself is native (`run-file-picker.native.ts`); the
 * steps and the words are here, so they can be tested without a phone.
 */

/** What the picker hands back: enough to check the file before reading it. */
export interface PickedRunFile {
  readonly name: string;
  /** Bytes, when the phone knows it before reading. */
  readonly size?: number;
  read(): Promise<ArrayBuffer>;
  /** Removes the copy the picker made in the app's cache. */
  discard(): void;
}

export type PickRunFile = () => Promise<PickedRunFile | 'canceled'>;

export type RunFileOutcome =
  | { readonly kind: 'canceled' }
  | { readonly kind: 'added'; readonly id: string; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string };

const RUN_FILE_EXTENSIONS = ['gpx', 'tcx', 'fit'] as const;

export const ADD_RUN_FROM_FILE = 'Add a run from a file';
export const RUN_FILE_ADDED = 'Run added. We’re checking it now; it shows below once it counts.';
export const RUN_FILE_ALREADY_ADDED = 'You’ve added this run before. It’s in your runs below.';
export const RUN_FILE_WRONG_KIND = 'Pick a GPX, TCX or FIT file from your watch or running app.';
export const RUN_FILE_TOO_BIG = 'That file is too big for one run. Export just the one run.';
/** A refusal the API didn't explain, such as an empty file. */
export const RUN_FILE_FAILED = 'Couldn’t add that file. Try a GPX, TCX or FIT file.';
/** Shown under the button: what a file run can and can't do (ADR-0020). */
export const RUN_FILE_NOTE = 'Runs from a file count toward your totals but can’t claim ground.';

/** Android often hides these from a strict type filter, so the extension decides. */
export const runFileProblem = (file: Pick<PickedRunFile, 'name' | 'size'>): string | undefined => {
  const dot = file.name.lastIndexOf('.');
  const extension = dot < 0 ? '' : file.name.slice(dot + 1).toLowerCase();
  if (!(RUN_FILE_EXTENSIONS as readonly string[]).includes(extension)) return RUN_FILE_WRONG_KIND;
  if (file.size !== undefined && file.size > MAX_RUN_FILE_BYTES) return RUN_FILE_TOO_BIG;
  return undefined;
};

/**
 * Pick a file, check it, send it. The run then shows in your runs as being
 * checked, like any run you record; the server decides whether it counts.
 */
export const addRunFromFile = async (
  pick: PickRunFile,
  api: { importActivityFile(file: ArrayBuffer): Promise<ActivityImportResponse> }
): Promise<RunFileOutcome> => {
  let picked: PickedRunFile | 'canceled';
  try {
    picked = await pick();
  } catch (error) {
    return { kind: 'failed', message: failureMessage(error, RUN_FILE_FAILED) };
  }
  if (picked === 'canceled') return { kind: 'canceled' };
  try {
    const problem = runFileProblem(picked);
    if (problem) return { kind: 'failed', message: problem };
    const bytes = await picked.read();
    if (bytes.byteLength > MAX_RUN_FILE_BYTES) return { kind: 'failed', message: RUN_FILE_TOO_BIG };
    const result = await api.importActivityFile(bytes);
    return {
      kind: 'added',
      id: result.id,
      message: result.imported ? RUN_FILE_ADDED : RUN_FILE_ALREADY_ADDED
    };
  } catch (error) {
    return { kind: 'failed', message: failureMessage(error, RUN_FILE_FAILED) };
  } finally {
    picked.discard();
  }
};

const SOURCE_LABEL: Readonly<Record<Exclude<ActivitySource, 'phone'>, string>> = {
  file: 'From a file',
  health_connect: 'From Health Connect',
  garmin: 'From Garmin',
  polar: 'From Polar',
  coros: 'From COROS',
  suunto: 'From Suunto',
  wahoo: 'From Wahoo'
};

/**
 * The badge on a run that wasn't recorded by the app: "From a file", with
 * the watch or app that made the file when it's known. Null for app runs.
 */
export const runSourceLabel = (
  source: ActivitySource | undefined,
  sourceDevice?: string
): string | null => {
  if (!source || source === 'phone') return null;
  const label = SOURCE_LABEL[source];
  return sourceDevice ? `${label} · ${sourceDevice}` : label;
};

/**
 * The mode a run's results are told in. A run that can't claim (a file run)
 * reads as a Free run, so its results never point at the Map to claim.
 */
export const resultsHudMode = (mode: HudMode, source: ActivitySource | undefined): HudMode =>
  source && !runSourceRules(source).canClaim && (mode === 'turf' || mode === 'ghost')
    ? 'free'
    : mode;
