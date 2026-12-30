import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isTabBarVisible, selectAppShell } from './navigation/app-shell.js';
import { tabs } from './navigation/types.js';
import { isRhoTone } from './rho-coach.js';
import {
  TOUR_STEPS,
  TOUR_VERSION,
  createMemoryTourStore,
  createTourStore,
  shouldStartTour,
  tourLinesPassTone,
  tourProgress,
  tourReducer,
  tourStep
} from './tutorial-model.js';

describe('guided tour (M9 9.21)', () => {
  it('walks Run → loops → Map → Quests → your runs', () => {
    expect(TOUR_STEPS.map((step) => step.id)).toEqual(['run', 'loops', 'map', 'quests', 'runs']);
    expect(new Set(TOUR_STEPS.map((step) => step.id)).size).toBe(TOUR_STEPS.length);
  });

  it('only spotlights buttons that are on screen on the step’s tab', () => {
    const bar = [...tabs.map((tab) => `tab-${tab.toLowerCase()}`), 'tab-start'];
    const home = readFileSync('src/screens/HomeScreen.tsx', 'utf8');
    for (const step of TOUR_STEPS) {
      expect(tabs).toContain(step.tab);
      if (step.targetId.startsWith('tab-')) {
        expect(bar).toContain(step.targetId);
        const shell = selectAppShell({
          activityRoute: 'idle',
          hasRecording: false,
          hasSelectedQuest: false,
          liveInteractive: false,
          mapInteractive: step.tab === 'Run'
        });
        expect(isTabBarVisible(shell)).toBe(true);
      } else {
        expect(step.tab).toBe('Home');
        expect(home).toContain(`<TutorialTarget id="${step.targetId}"`);
      }
    }
  });

  it('never asks the runner to choose a kind of run, and sends quest runs through the quest', () => {
    for (const step of TOUR_STEPS)
      expect(`${step.title} ${step.rhoLine}`).not.toMatch(
        /\b(pick|choose|mode|three ways|free run|turf run|quest run)\b/i
      );
    const line = (id: string) => TOUR_STEPS.find((step) => step.id === id)?.rhoLine;
    expect(line('loops')).toMatch(/claim it after you save/i);
    expect(line('quests')).toMatch(/start it from there/i);
  });

  it('never opens the map: loading it stalled the step it was on', () => {
    expect(TOUR_STEPS.some((step) => step.tab === 'Run')).toBe(false);
  });

  it('moves next and back, and skip or the last Next ends it', () => {
    let state = tourReducer({ index: 0 }, 'back');
    expect(state).toEqual({ index: 0 });
    state = tourReducer(state, 'next');
    expect(tourStep(state)?.id).toBe('loops');
    expect(tourProgress(state)).toBe('Step 2 of 5');
    expect(tourReducer(state, 'skip')).toBe('done');
    expect(tourReducer({ index: TOUR_STEPS.length - 1 }, 'next')).toBe('done');
    expect(tourReducer('done', 'next')).toBe('done');
    expect(tourStep('done')).toBeUndefined();
  });

  it('speaks in Rho’s voice: short, kind, never about pace', () => {
    expect(tourLinesPassTone()).toBe(true);
    for (const step of TOUR_STEPS) {
      expect(isRhoTone(step.rhoLine)).toBe(true);
      expect(step.rhoLine.length).toBeLessThanOrEqual(90);
      expect(step.title.split(' ').length).toBeLessThanOrEqual(4);
    }
  });

  it('remembers per account that the tour was done, by version', async () => {
    const store = createMemoryTourStore();
    expect(await shouldStartTour('a', store)).toBe(true);
    await store.markDone('a');
    expect(await shouldStartTour('a', store)).toBe(false);
    expect(await shouldStartTour('b', store)).toBe(true);
    await store.markDone('b', TOUR_VERSION - 1);
    expect(await shouldStartTour('b', store)).toBe(true);
  });

  it('keeps only a version number in secure storage, and never blocks on a storage failure', async () => {
    const backing = new Map<string, string>();
    const secure = {
      getItemAsync: vi.fn(async (key: string) => backing.get(key) ?? null),
      setItemAsync: vi.fn(async (key: string, value: string) => void backing.set(key, value)),
      deleteItemAsync: vi.fn(async () => undefined)
    };
    const store = createTourStore(secure);
    await store.markDone('acc-1');
    expect([...backing.entries()]).toEqual([['runsphere.tour.acc-1', String(TOUR_VERSION)]]);
    expect(await store.completedVersion('acc-1')).toBe(TOUR_VERSION);

    const broken = createTourStore({
      getItemAsync: async () => {
        throw new Error('locked');
      },
      setItemAsync: async () => {
        throw new Error('locked');
      },
      deleteItemAsync: async () => undefined
    });
    expect(await broken.completedVersion('acc-1')).toBe(0);
    await expect(broken.markDone('acc-1')).resolves.toBeUndefined();
  });
});
