import { describe, expect, it } from 'vitest';
import {
  acquisitionProgress,
  beginPreparationAcquisition,
  preparationFix,
  preparationInterrupted,
  preparationTimeout
} from './activity-preparation-model.js';

const fix = (accuracy: number) => ({
  recordedAt: '2026-08-28T06:00:00.000Z',
  latitude: 19,
  longitude: 72,
  accuracy,
  altitude: null
});

describe('preparation orchestration model', () => {
  it('keeps acquisition in memory until three reusable fixes make it ready', () => {
    let state = beginPreparationAcquisition(0);
    state = preparationFix(state, fix(51), 1_000);
    state = preparationFix(state, fix(50), 2_000);
    state = preparationFix(state, fix(10), 3_000);
    expect(state).toMatchObject({ status: 'acquiring', usableFixes: 2 });
    expect(preparationFix(state, fix(8), 4_000)).toMatchObject({
      status: 'ready',
      usableFixes: 3
    });
  });

  it('shows the warm-up as progress, starting empty and filling with each usable fix', () => {
    let state = beginPreparationAcquisition(0);
    expect(acquisitionProgress(state)).toEqual({
      percent: 0,
      label: 'GPS signal, 0 of 3 checks done'
    });
    state = preparationFix(state, fix(8), 1_000);
    state = preparationFix(state, fix(8), 2_000);
    expect(acquisitionProgress(state)).toMatchObject({ percent: 67 });
  });

  it('returns timeout recovery without producing a durable session', () => {
    expect(preparationTimeout(beginPreparationAcquisition(0), 30_000)).toMatchObject({
      status: 'timed-out'
    });
  });
});

describe('preparationInterrupted', () => {
  it('stops a start only when the app is really in the background', () => {
    expect(preparationInterrupted('background')).toBe(true);
    expect(preparationInterrupted('active')).toBe(false);
    // iOS, during and just after the Face ID / passcode sheet.
    expect(preparationInterrupted('inactive')).toBe(false);
    expect(preparationInterrupted(undefined)).toBe(false);
  });
});
