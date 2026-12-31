import { describe, expect, it } from 'vitest';
import { isGlassShell, isTabBarVisible, selectAppShell } from './app-shell.js';

const standard = {
  activityRoute: 'idle' as const,
  hasRecording: false,
  hasSelectedQuest: false,
  liveInteractive: false
};

describe('app shell selection', () => {
  it('keeps standard tab screens scroll-owned and results scrollable', () => {
    expect(selectAppShell({ ...standard, mapInteractive: false })).toBe('tab-scroll');
    expect(selectAppShell({ ...standard, activityRoute: 'result', mapInteractive: false })).toBe(
      'focused-scroll'
    );
    expect(selectAppShell({ ...standard, hasRecording: true, mapInteractive: false })).toBe(
      'focused-scroll'
    );
  });

  it('prepares a run on the map without the tab bar', () => {
    // Wherever the run was started from: a tab, the map, or a quest.
    for (const from of [
      { mapInteractive: false },
      { mapInteractive: true },
      { mapInteractive: false, hasSelectedQuest: true }
    ]) {
      const shell = selectAppShell({ ...standard, ...from, activityRoute: 'prepare' });
      expect(shell).toBe('focused-map');
      expect(isTabBarVisible(shell)).toBe(false);
    }
  });

  it('gives the zone map gestures a flex shell while retaining the tab bar', () => {
    expect(selectAppShell({ ...standard, mapInteractive: true })).toBe('tab-map');
    expect(isTabBarVisible('tab-map')).toBe(true);
    expect(isTabBarVisible('tab-scroll')).toBe(true);
  });

  it('gives every surface opened over a tab a focused shell', () => {
    // Each owns a back header; the tab bar underneath it would offer two ways
    // out of the same screen.
    for (const focus of ['route-preview', 'challenges'] as const)
      expect(selectAppShell({ ...standard, focus, mapInteractive: true })).toBe('focused-scroll');
    // The quest list scrolls itself. A quest opened from it still gets the map.
    const quests = { ...standard, focus: 'quests' as const, mapInteractive: true };
    expect(selectAppShell(quests)).toBe('focused-list');
    expect(isTabBarVisible('focused-list')).toBe(false);
    expect(selectAppShell({ ...quests, hasSelectedQuest: true })).toBe('focused-map');
    expect(isTabBarVisible('focused-scroll')).toBe(false);
  });

  it('keeps the tab bar for a tab that has nothing open over it', () => {
    expect(selectAppShell({ ...standard, focus: 'none', mapInteractive: false })).toBe(
      'tab-scroll'
    );
  });

  it('reserves focused flex ownership for interactive Live recording', () => {
    expect(
      selectAppShell({
        ...standard,
        hasRecording: true,
        liveInteractive: true,
        mapInteractive: false
      })
    ).toBe('focused-flex');
    expect(isTabBarVisible('focused-scroll')).toBe(false);
    expect(isTabBarVisible('focused-flex')).toBe(false);
  });

  it('draws the glow behind everything but maps and the live run (ADR-0026)', () => {
    const shells = [
      'tab-scroll',
      'tab-map',
      'focused-scroll',
      'focused-list',
      'focused-flex',
      'focused-map'
    ] as const;
    expect(shells.filter(isGlassShell)).toEqual(['tab-scroll', 'focused-scroll', 'focused-list']);
  });

  it('opens a selected quest on its own edge-to-edge map without the tab bar', () => {
    const shell = selectAppShell({ ...standard, hasSelectedQuest: true, mapInteractive: false });
    expect(shell).toBe('focused-map');
    expect(isTabBarVisible(shell)).toBe(false);
    expect(
      selectAppShell({
        ...standard,
        hasSelectedQuest: true,
        hasRecording: true,
        mapInteractive: false
      })
    ).toBe('focused-scroll');
  });
});
