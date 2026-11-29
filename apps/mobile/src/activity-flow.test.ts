import { describe, expect, it } from 'vitest';
import {
  activityFlowReducer,
  activityOriginReturn,
  initialActivityRoute,
  mayInterrupt,
  showsModePicker,
  type ActivityOrigin
} from './activity-flow.js';

const quest = {
  id: 'quest-1',
  title: 'River loop',
  distanceMeters: 2_000,
  estimatedActiveMinutes: 30,
  checkpointCount: 3,
  accessibility: 'step-free' as const,
  openHours: { timezone: 'UTC', schedule: 'Always', status: 'open' as const }
};

describe('activity flow', () => {
  it('keeps the origin explicit through preparation and live states', () => {
    const prepare = activityFlowReducer(initialActivityRoute, {
      type: 'start-run',
      origin: { kind: 'quests' },
      start: { mode: 'free' }
    });
    expect(prepare).toEqual({
      screen: 'prepare',
      origin: { kind: 'quests' },
      start: { mode: 'free' }
    });
    expect(activityFlowReducer(prepare, { type: 'recording-active' })).toEqual({
      screen: 'live',
      origin: { kind: 'quests' }
    });
  });

  it('opens the mode picker, then the prepare screen for the mode picked (M9 9.6)', () => {
    const choose = activityFlowReducer(initialActivityRoute, {
      type: 'choose-mode',
      origin: { kind: 'home' }
    });
    expect(choose).toEqual({ screen: 'choose', origin: { kind: 'home' } });
    // Nothing records from the picker.
    expect(activityFlowReducer(choose, { type: 'recording-active' })).toBe(choose);
    expect(
      activityFlowReducer(choose, {
        type: 'start-run',
        origin: choose.screen === 'choose' ? choose.origin : { kind: 'home' },
        start: { mode: 'turf' }
      })
    ).toEqual({ screen: 'prepare', origin: { kind: 'home' }, start: { mode: 'turf' } });
    expect(activityFlowReducer(choose, { type: 'exit' })).toEqual(initialActivityRoute);
  });

  it('carries the chosen mode and its target to the prepare screen', () => {
    expect(
      activityFlowReducer(initialActivityRoute, {
        type: 'start-run',
        origin: { kind: 'quest-detail', quest },
        start: { mode: 'quest', questId: quest.id }
      })
    ).toEqual({
      screen: 'prepare',
      origin: { kind: 'quest-detail', quest },
      start: { mode: 'quest', questId: 'quest-1' }
    });
    expect(
      activityFlowReducer(initialActivityRoute, {
        type: 'start-run',
        origin: { kind: 'map' },
        start: { mode: 'ghost', ghostClaimId: 'claim-1' }
      })
    ).toMatchObject({ start: { mode: 'ghost', ghostClaimId: 'claim-1' } });
  });

  it('synchronizes a recovered durable session to Live using a safe Home return origin', () => {
    expect(
      activityFlowReducer(initialActivityRoute, {
        type: 'restore-recording',
        origin: { kind: 'home' }
      })
    ).toEqual({ screen: 'live', origin: { kind: 'home' } });
  });

  it('restores the selected quest detail instead of silently returning Home', () => {
    const origin: ActivityOrigin = { kind: 'quest-detail', quest };
    expect(activityOriginReturn(origin)).toEqual({
      activeTab: 'Home',
      focus: 'quests',
      selectedQuest: quest
    });
  });

  it('returns a zone-map run to the map, where the claim it was chasing is', () => {
    expect(activityOriginReturn({ kind: 'map' })).toEqual({ activeTab: 'Map', focus: 'none' });
    expect(activityOriginReturn({ kind: 'home' })).toEqual({ activeTab: 'Home', focus: 'none' });
  });

  it('clears transient activity state on tab changes, logout, and exit', () => {
    const route = {
      screen: 'prepare' as const,
      origin: { kind: 'home' as const },
      start: { mode: 'turf' as const }
    };
    expect(activityFlowReducer(route, { type: 'select-tab' })).toEqual(initialActivityRoute);
    expect(activityFlowReducer(route, { type: 'logout' })).toEqual(initialActivityRoute);
    expect(activityFlowReducer(route, { type: 'exit' })).toEqual(initialActivityRoute);
  });
});

describe('full-screen sheets and a run', () => {
  const live = { screen: 'live', origin: { kind: 'home' } } as const;

  it('wait while a run is being set up', () => {
    expect(
      mayInterrupt({ screen: 'prepare', origin: { kind: 'home' }, start: { mode: 'free' } })
    ).toBe(false);
  });

  it.each(['active', 'resumed', 'paused', 'finishing'] as const)(
    'wait while a run is %s, so GPS keeps recording',
    (state) => {
      expect(mayInterrupt(live, state)).toBe(false);
      // A run restored after a restart has the same protection.
      expect(mayInterrupt(initialActivityRoute, state)).toBe(false);
    }
  );

  it('show once nothing is recording', () => {
    expect(mayInterrupt(initialActivityRoute)).toBe(true);
    expect(mayInterrupt({ screen: 'result', origin: { kind: 'home' } }, 'completed-local')).toBe(
      true
    );
    expect(mayInterrupt(initialActivityRoute, 'processed')).toBe(true);
  });
});

describe('the mode picker', () => {
  it('is the Run tab at rest, and whenever a mode is being chosen', () => {
    expect(showsModePicker(initialActivityRoute, 'Run', 'none')).toBe(true);
    expect(showsModePicker({ screen: 'choose', origin: { kind: 'home' } }, 'Home', 'none')).toBe(
      true
    );
    expect(showsModePicker(initialActivityRoute, 'Home', 'none')).toBe(false);
  });

  it('gives way to the routes screen opened from it', () => {
    // "Browse running routes" exits the choice and opens the surface.
    const afterBrowse = activityFlowReducer(
      { screen: 'choose', origin: { kind: 'home' } },
      { type: 'exit' }
    );

    expect(showsModePicker(afterBrowse, 'Run', 'route-preview')).toBe(false);
  });
});
