import {
  acquisitionTimeout,
  advanceAcquisition,
  startAcquisition,
  type AcquisitionState
} from './activity-acquisition';
import type { LocationSample } from './activity-recorder-core';

/**
 * Preparation is intentionally in-memory. We create the durable activity row only after this
 * model reaches ready, so denied, cancelled, and timed-out attempts cannot appear in history or
 * recovery. Legacy pre-route rows are discarded during signed-in initialization.
 */
export const beginPreparationAcquisition = (nowMs: number, synthetic = false): AcquisitionState =>
  startAcquisition(nowMs, synthetic);

export const preparationFix = (
  state: AcquisitionState,
  sample: LocationSample,
  nowMs: number
): AcquisitionState => advanceAcquisition(state, sample, nowMs);

export const preparationTimeout = (state: AcquisitionState, nowMs: number): AcquisitionState =>
  acquisitionTimeout(state, nowMs);

/** Said under the GPS progress bar while the warm-up runs. */
export const ACQUISITION_HINT = 'Hold still while GPS locks on.';

/**
 * The warm-up as a bar: how far along it is, and what a screen reader says.
 * "2 of 3 usable fixes" was accurate but read like a debug line; the bar says
 * the same thing at a glance. Warm-up fixes still never become route points.
 */
export const acquisitionProgress = (
  state: AcquisitionState
): { percent: number; label: string } => {
  const required = Math.max(1, state.requiredFixes);
  const done = Math.min(state.usableFixes, required);
  return {
    percent: Math.round((done / required) * 100),
    label: `GPS signal, ${done} of ${required} checks done`
  };
};

/**
 * Whether a run that has just passed the GPS gate must not start because the
 * app is away. Only a real background counts: iOS reports `inactive` while the
 * Face ID / passcode sheet is up and for a moment after, which is exactly when
 * the first fixes land, and refusing then cancelled every start on iPhone.
 * Android never reports `inactive`.
 */
export const preparationInterrupted = (appState: string | null | undefined): boolean =>
  appState === 'background';
