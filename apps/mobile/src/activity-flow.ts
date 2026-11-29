import type { QuestSummary } from '@runsphere/contracts';
import type { Tab } from './navigation/types';
import type { RecordingState } from './activity-recorder-core';
import type { RunStart } from './run-start';

export type ActivityOrigin =
  | { readonly kind: 'home' }
  /** Started from the quest catalogue, which opens over Home rather than owning a tab. */
  | { readonly kind: 'quests' }
  /**
   * Started from the zone map — including a Ghost Race, which begins by
   * tapping somebody's ground. Its own origin rather than reusing `home`
   * because the map is where the result matters: somebody who has just run a
   * loop to take a claim wants to see the claim, not the Home tab.
   */
  | { readonly kind: 'map' }
  | { readonly kind: 'quest-detail'; readonly quest: QuestSummary };

/**
 * A surface that opens over a tab and owns its own back affordance: the
 * challenge list, the quest catalogue, and the route suggestions. Held apart
 * from `Tab` because none of these appear in the five-tab bar, and returning
 * from a run has to restore the one the run was started from.
 */
export type FocusedSurface = 'none' | 'challenges' | 'quests' | 'route-preview';

export type ActivityRoute =
  | { readonly screen: 'idle' }
  /** The mode picker (M9 9.6): nothing is recording and no mode is chosen yet. */
  | { readonly screen: 'choose'; readonly origin: ActivityOrigin }
  /**
   * `start` is the mode the run will be recorded as. It lives only on the
   * prepare screen: from the moment recording begins it is on the local
   * session, which survives a restart and this route does not.
   */
  | { readonly screen: 'prepare'; readonly origin: ActivityOrigin; readonly start: RunStart }
  | { readonly screen: 'live'; readonly origin: ActivityOrigin }
  | { readonly screen: 'result'; readonly origin: ActivityOrigin };

export const initialActivityRoute: ActivityRoute = { screen: 'idle' };

export type ActivityFlowEvent =
  | { readonly type: 'choose-mode'; readonly origin: ActivityOrigin }
  | { readonly type: 'start-run'; readonly origin: ActivityOrigin; readonly start: RunStart }
  | { readonly type: 'recording-active' }
  | { readonly type: 'recording-finished' }
  | { readonly type: 'restore-recording'; readonly origin: ActivityOrigin }
  | { readonly type: 'exit' }
  | { readonly type: 'select-tab' }
  | { readonly type: 'logout' };

/** Keeps the activity destination and its return target independent of tab selection. */
export const activityFlowReducer = (
  route: ActivityRoute,
  event: ActivityFlowEvent
): ActivityRoute => {
  if (event.type === 'choose-mode') return { screen: 'choose', origin: event.origin };
  if (event.type === 'start-run')
    return { screen: 'prepare', origin: event.origin, start: event.start };
  if (event.type === 'select-tab' || event.type === 'logout' || event.type === 'exit')
    return initialActivityRoute;
  if (event.type === 'restore-recording') return { screen: 'live', origin: event.origin };
  if (event.type === 'recording-active' && route.screen === 'prepare')
    return { screen: 'live', origin: route.origin };
  if (event.type === 'recording-finished' && route.screen === 'live')
    return { screen: 'result', origin: route.origin };
  return route;
};

/**
 * Where finishing or abandoning a run puts the reader back.
 *
 * A quest run returns to the quest, not to the tab underneath it: somebody who
 * ran a checkpoint loop wants to see what the loop did to that quest.
 */
export const activityOriginReturn = (
  origin: ActivityOrigin
): {
  activeTab: Tab;
  focus: FocusedSurface;
  selectedQuest?: QuestSummary;
} => {
  if (origin.kind === 'quest-detail')
    return { activeTab: 'Home', focus: 'quests', selectedQuest: origin.quest };
  if (origin.kind === 'quests') return { activeTab: 'Home', focus: 'quests' };
  if (origin.kind === 'map') return { activeTab: 'Map', focus: 'none' };
  return { activeTab: 'Home', focus: 'none' };
};

/**
 * Whether the mode picker is the screen: asked for, or the Run tab at rest. A
 * surface opened over the tab (Browse running routes) comes first, or the tap
 * left the picker up with the tab bar hidden and no way out.
 */
export const showsModePicker = (route: ActivityRoute, tab: Tab, focus: FocusedSurface): boolean =>
  route.screen === 'choose' || (tab === 'Run' && route.screen === 'idle' && focus === 'none');

/**
 * Whether a full-screen sheet (an invite, changed terms) may take over. Not
 * while a run is being set up or recorded: the run screen owns the location
 * stream, so replacing it stopped GPS while the run's clock kept going. The
 * sheet waits and shows once the run is finished.
 */
export const mayInterrupt = (route: ActivityRoute, recordingState?: RecordingState): boolean =>
  route.screen !== 'prepare' &&
  !(recordingState && ['active', 'resumed', 'paused', 'finishing'].includes(recordingState));

export const routeOrigin = (route: ActivityRoute): ActivityOrigin | undefined =>
  route.screen === 'idle' ? undefined : route.origin;
