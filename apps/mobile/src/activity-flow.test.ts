import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  activityFlowReducer,
  activityOriginReturn,
  initialActivityRoute,
  mayInterrupt,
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
      origin: { kind: 'map' },
      start: { mode: 'free' }
    });
    expect(prepare).toEqual({
      screen: 'prepare',
      origin: { kind: 'map' },
      start: { mode: 'free' }
    });
    expect(activityFlowReducer(prepare, { type: 'recording-active' })).toEqual({
      screen: 'live',
      origin: { kind: 'map' }
    });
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

  it('returns to the run map, or to Home for a suggested route', () => {
    expect(activityOriginReturn({ kind: 'map' })).toEqual({ activeTab: 'Run', focus: 'none' });
    expect(activityOriginReturn({ kind: 'home' })).toEqual({ activeTab: 'Home', focus: 'none' });
  });

  it('begins a run only from the run map, a quest or a chosen route (ADR-0033)', () => {
    const app = readFileSync('App.tsx', 'utf8');
    const starts = [...app.matchAll(/openActivity\('([a-z-]+)'/g)].map(([, origin]) => origin);
    // Home twice: the route suggestions, with and without one.
    expect(starts.sort()).toEqual(['home', 'home', 'map', 'quest-detail']);
    // The shortcut opens the map, except on the map itself or over a Profile draft.
    expect(app.replace(/\s+/g, ' ')).toContain(
      "onStart={ activeTab === 'Run' || (activeTab === 'Profile' && !profileOverview) ? undefined : openRunMap }"
    );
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
