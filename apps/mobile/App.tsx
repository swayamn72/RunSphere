import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Alert, AppState, Linking, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { activityQueue } from './src/activity-queue.native';
import { accountScopeFor, legacyAccountScopesFor } from './src/account-scope';
import { acceptsAccountRecovery, accountRecoveryPending } from './src/account-recovery-model';
import { activityRecorder } from './src/activity-recorder.native';
import { LocalDataLockedError } from './src/encrypted-sqlite.native';
import { StorageRecovery } from './src/components/StorageRecovery';
import type { ActivitySession } from './src/activity-recorder-core';
import type { QuestDetail, QuestSummary } from '@runsphere/contracts';
import type { AuthSession, StoredAuthSession } from './src/auth-storage-core';
import { createActivitySyncCoordinator } from './src/activity-sync';
import { MobileApiClient } from './src/api-client';
import { authStorage } from './src/auth-storage.native';

import type * as BackgroundFetchModule from 'expo-background-fetch';
import type * as TaskManagerModule from 'expo-task-manager';

/**
 * Background sync's native modules, loaded defensively. A build without them
 * must still start (sync then happens only in the foreground) rather than
 * crash at module load, and `TaskManager.defineTask` has to run synchronously
 * at module scope, so neither a static import nor `import()` fits. The types
 * come from the type-only imports above.
 */
const loadBackgroundModules = (): {
  BackgroundFetch: typeof BackgroundFetchModule | null;
  TaskManager: typeof TaskManagerModule | null;
} => {
  try {
    return {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module, see above
      BackgroundFetch: require('expo-background-fetch') as typeof BackgroundFetchModule,
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module, see above
      TaskManager: require('expo-task-manager') as typeof TaskManagerModule
    };
  } catch {
    return { BackgroundFetch: null, TaskManager: null };
  }
};
const { BackgroundFetch, TaskManager } = loadBackgroundModules();

import { FocusedFlexShell, FocusedScrollShell, TabScrollShell } from './src/components/ScreenShell';
import type { LocationObject } from 'expo-location';
import {
  RUN_LOCATION_TASK,
  markRunLocationTaskReady,
  publishRunLocations
} from './src/location-adapter';
import { inviteTokenFromUrl, showInviteSheet } from './src/invite-link';
import { runBackgroundSync } from './src/background-sync';
import { brandReturnFromUrl, brandReturns } from './src/brand-sign-in-return';
import { HealthPermissionsInfo } from './src/screens/HealthPermissionsInfo';
import { isHealthPermissionsLink } from './src/screens/health-permissions-model';
import { InviteAcceptSheet } from './src/screens/InviteAcceptSheet';
import { RunsSharingPrompt } from './src/screens/RunsSharingPrompt';
import { RunDetailProvider } from './src/screens/RunDetailHost';
import { RunnerProfileSheet, type RunnerSelection } from './src/screens/RunnerProfileSheet';
import { RunDetailScreen } from './src/screens/RunDetailScreen';
import { needsLegalPrompt, type LegalPrompt } from './src/screens/runs-sharing-prompt-model';
import { useAppStyles } from './src/components/styles';
import { createSessionLogout } from './src/logout-coordinator';
import { LogoutScreen } from './src/screens/LogoutScreen';
import { DELETION_DONE_MESSAGE, DELETION_DONE_TITLE } from './src/screens/account-deletion-model';
import { setGuidanceStore } from './src/loop-guidance';
import { persistentGuidanceStore } from './src/loop-guidance.native';
import {
  setTourStore,
  shouldStartTour,
  tourReducer,
  tourStore,
  type TourAction,
  type TourState
} from './src/tutorial-model';
import { TutorialOverlay } from './src/components/TutorialOverlay';
import { BlurTargetView } from 'expo-blur';
import {
  persistentHomeZoneStore,
  persistentTourStore,
  persistentTurfStoryStore
} from './src/tour-secure-store.native';
import { TurfStoryScreen } from './src/screens/TurfStoryScreen';
import { markTurfStorySeen, setTurfStoryStore } from './src/screens/turf-story-model';
import { registerForPush, revokePushRegistration } from './src/push-registration';
import { nativePushTokenSource, pushRegistrationStore } from './src/push-registration.native';
import { RunMapScreen } from './src/screens/RunMapScreen';
import { dockClearance } from './src/navigation/dock';
import { MapCredit, MapCreditCovered } from './src/maps/MapCredit';
import { clearSnapshots } from './src/maps/map-snapshots';
import { TabBar } from './src/navigation/TabBar';
import { useTabAvatar } from './src/navigation/use-tab-avatar';
import { GlowBackdrop } from './src/components/GlowBackdrop';
import { isTabBarVisible, selectAppShell } from './src/navigation/app-shell';
import {
  activityFlowReducer,
  activityOriginReturn,
  initialActivityRoute,
  mayInterrupt,
  routeOrigin,
  type FocusedSurface
} from './src/activity-flow';
import { TURF_RUN, type RunStart } from './src/run-start';
import { landingTab, type Tab } from './src/navigation/types';
import { initialOnboardingState, onboardingReducer } from './src/onboarding';
import { ActivityRecording } from './src/screens/ActivityScreens';
import { Onboarding } from './src/screens/OnboardingScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { createSafetyShareSender } from './src/safety-share-sender';
import { ProfileScreen } from './src/screens/ProductScreens';
import { createProfileCache } from './src/screens/profile-cache';
import { PlayScreen } from './src/screens/PlayScreen';
import { ExploreScreen } from './src/screens/ExploreScreen';
import { RoutePreviewScreen } from './src/screens/RoutePreviewScreen';
import type { RouteGuide, RoutePreviewCard } from './src/screens/route-preview-model';
import {
  NOTIFICATION_TARGET_FOCUS,
  NOTIFICATION_TARGET_TAB
} from './src/screens/notifications-model';
import { TurfScreen } from './src/screens/TurfScreen';
import { prefetchTurfWorldStyle } from './src/maps/turf-world-style-cache';
import { TurfTabRetention } from './src/maps/TurfTabRetention';
import { QuestDetailScreen } from './src/screens/QuestDetailScreen';
import { GlassScreen } from './src/components/GlassScreen';
import { ForceTheme, SurfaceScope, ThemeProvider } from './src/theme/theme';
import {
  persistentColourThemeStore,
  persistentThemePreferenceStore
} from './src/theme/theme-preference.native';
import { loadDeviceMapPreferences } from './src/maps/map-preferences-device.native';
import { WEARABLES_ENABLED } from './src/launch-features';
import { clearAccountOnPhone } from './src/account-on-phone';
import { useHealthConnectAutoSync } from './src/health-connect-auto';
import { configureHaptics } from './src/haptics';
import { persistentHapticsPreferenceStore } from './src/haptics-preference.native';

// Guidance memory is resolved through the registry so no screen imports a
// native secure-storage module.
setGuidanceStore(persistentGuidanceStore);
setTourStore(persistentTourStore);
setTurfStoryStore(persistentTurfStoryStore);
const apiClient = new MobileApiClient(undefined, fetch, authStorage);
const sessionLogout = createSessionLogout({
  api: apiClient,
  auth: authStorage,
  queue: activityQueue,
  clearAccount: clearAccountOnPhone,
  push: { revoke: () => revokePushRegistration({ api: apiClient, store: pushRegistrationStore }) },
  pushStore: pushRegistrationStore
});
const activitySync = createActivitySyncCoordinator(apiClient, activityRecorder);
const safetyShareSender = createSafetyShareSender({
  async listActiveSafetyShares(accountId, recordingId) {
    // An ordinary offline run has no contacts to look up or warn about.
    if (!(await activityRecorder.safety.hasRecording(accountId, recordingId))) return undefined;
    const shares = await apiClient.listActiveSafetyShares(accountId);
    const stopped = await activityRecorder.safety.suppressed(accountId);
    return shares.filter((share) => !stopped.has(share.id) && !stopped.has(share.recordingId));
  },
  sendSafetyShareUpdate: (id, update, accountId) =>
    apiClient.sendSafetyShareUpdate(id, update, accountId)
});
const recordingShares = {
  ...safetyShareSender,
  end(recordingId: string, accountId: string) {
    safetyShareSender.end(recordingId, accountId);
    void activityRecorder.safety.flush(accountId, apiClient);
  }
};
const accountIdFromSession = (session: AuthSession): string => accountScopeFor(session);

const BACKGROUND_SYNC_TASK = 'background-activity-sync';
/** How long Home waits for the terms check before opening anyway. */
const LEGAL_CHECK_WAIT_MS = 2000;

if (TaskManager && BackgroundFetch) {
  try {
    TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
      const outcome = await runBackgroundSync({
        readAccountId: async () => {
          await activityQueue.initialize();
          if (await activityQueue.pendingLogout()) return undefined;
          const session = await authStorage.read();
          return session ? accountIdFromSession(session) : undefined;
        },
        openStore: () => activityRecorder.initialize(),
        syncPending: async (accountId) => {
          const [results] = await Promise.all([
            activitySync.syncPending(accountId),
            activityRecorder.safety.flush(accountId, apiClient)
          ]);
          return results;
        },
        onError: (error) => console.error('Background sync failed:', error)
      });
      return outcome === 'new-data'
        ? BackgroundFetch!.BackgroundFetchResult.NewData
        : outcome === 'no-data'
          ? BackgroundFetch!.BackgroundFetchResult.NoData
          : BackgroundFetch!.BackgroundFetchResult.Failed;
    });
  } catch (error) {
    console.warn('Could not register background sync task:', error);
  }
}

// Screen-off run recording (M8 C.3). Android delivers the foreground service's
// locations here, so the task has to be defined at module scope like the one
// above. Without TaskManager, runs fall back to on-screen recording.
if (TaskManager) {
  try {
    TaskManager.defineTask<{ locations?: LocationObject[] }>(
      RUN_LOCATION_TASK,
      async ({ data, error }) => {
        if (error || !data?.locations) return;
        publishRunLocations(data.locations);
      }
    );
    markRunLocationTaskReady();
  } catch (error) {
    console.warn('Could not register run location task:', error);
  }
}

/**
 * What the screen switch below returns for Turf on the Run tab. The Turf screen itself
 * is drawn outside the switch so it can stay mounted while hidden; this marker
 * tells the shell that the map is the screen being shown.
 */
const MAP_SLOT = <></>;

const keepAliveStyles = StyleSheet.create({
  clear: { backgroundColor: 'transparent' },
  shown: { flex: 1 },
  // Out of layout and out of sight, but the native map and its state live on.
  hidden: { display: 'none' }
});

// Device map settings (3D buildings). Read once; maps redraw if it changes the default.
void loadDeviceMapPreferences();

export default function App() {
  useEffect(() => {
    void configureHaptics(persistentHapticsPreferenceStore);
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider
        store={persistentThemePreferenceStore}
        colourStore={persistentColourThemeStore}
      >
        <RunSphereApp />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function RunSphereApp() {
  const insets = useSafeAreaInsets();
  const styles = useAppStyles();
  const [onboarding, dispatch] = useReducer(onboardingReducer, initialOnboardingState);
  const [activeTab, setActiveTab] = useState<Tab>(landingTab);
  const [turf, setTurf] = useState<{ runId?: string }>();
  const openTurf = (runId?: string) => {
    setTurf(runId ? { runId } : {});
    setFocus('none');
    setSelectedQuest(undefined);
    setActiveTab('Run');
  };
  const openRunMap = () => {
    setTurf(undefined);
    setActiveTab('Run');
  };
  useEffect(() => {
    if (activeTab !== 'Run') setTurf(undefined);
  }, [activeTab]);
  const [activityRoute, dispatchActivityRoute] = useReducer(
    activityFlowReducer,
    initialActivityRoute
  );
  const [recording, setRecording] = useState<ActivitySession>();
  const [accountId, setAccountId] = useState<string>();
  // Invalidate even queued pictures when the account leaves the screen.
  useEffect(() => () => clearSnapshots(), [accountId]);
  // Undefined keeps the current screen. A null target preserves runs on expiry.
  const [signOutTarget, setSignOutTarget] = useState<string | null>();
  const [accountDeleted, setAccountDeleted] = useState(false);
  useEffect(() => {
    if (!accountId) return;
    const retry = () => void activityRecorder.safety.flush(accountId, apiClient);
    retry();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') retry();
    });
    const timer = setInterval(retry, 30_000);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [accountId]);
  const [runner, setRunner] = useState<RunnerSelection>();
  // Only the newest authenticated recovery may restore a local route.
  const recoveryAttempt = useRef(0);
  const profileCache = useMemo(
    () => (accountId ? createProfileCache(apiClient) : undefined),
    [accountId]
  );
  const tabAvatar = useTabAvatar(profileCache, activeTab);
  // Opening Profile retries any run that hasn't uploaded yet, as the old
  // "Your runs" list did, so a run that failed offline doesn't wait for the
  // next background sync. One upload per run is kept by `activitySync` (B58).
  useEffect(() => {
    if (activeTab !== 'Profile' || !accountId) return;
    void activitySync
      .syncPending(accountId)
      .then((results) => {
        if (results.length) profileCache?.runs.invalidate();
      })
      .catch(() => undefined);
  }, [activeTab, accountId, profileCache]);
  // Cleared, not just expired, so a run list already open loads again (B128).
  const refreshRuns = useCallback(() => profileCache?.runs.invalidate(true), [profileCache]);
  // New watch runs on app open, for an account that connected Health Connect (ADR-0020 4c).
  useHealthConnectAutoSync({
    enabled: WEARABLES_ENABLED && onboarding.step === 'complete',
    accountId,
    api: apiClient,
    onAdded: refreshRuns
  });
  /** The How Turf works story, over everything while it plays. */
  const [storyOpen, setStoryOpen] = useState(false);
  // Fetch the run map's dark style once signed in, so the first visit opens on it.
  useEffect(() => {
    if (accountId) prefetchTurfWorldStyle();
  }, [accountId]);
  const [initializationState, setInitializationState] = useState<
    'loading' | 'ready' | 'storage-failure'
  >('loading');
  // Native initialization runs only once per process. A phone can resume the
  // same process days later, or keep the app open across a retention deadline.
  useEffect(() => {
    if (initializationState !== 'ready') return;
    const sweep = () => void activityRecorder.purgeExpiredSamples();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sweep();
    });
    const timer = setInterval(sweep, 60 * 60 * 1_000);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [initializationState]);
  const [selectedQuest, setSelectedQuest] = useState<QuestSummary>();
  /**
   * The surface open over the current tab, if any. One value rather than a
   * boolean per screen: the challenge list, the quest catalogue, and the route
   * preview are mutually exclusive, and a pair of booleans could put two of
   * them on screen at once.
   */
  const [focus, setFocus] = useState<FocusedSurface>('none');
  /**
   * An accepted route suggestion, held here rather than on the session: a guide
   * is a reference for one run, and nothing about a saved activity depends on
   * whether one was on screen (`map-ux.md` 1.5).
   */
  const [routeGuide, setRouteGuide] = useState<RouteGuide>();
  const [homeLoop, setHomeLoop] = useState<RoutePreviewCard>();
  /**
   * The stops of the quest a Quest run is for, so the live HUD can tick them
   * off (M9 9.7). Keyed on the session, so a run restored after a restart
   * gets its list back once the app is online.
   */
  const [questRun, setQuestRun] = useState<QuestDetail>();
  const questRunId = recording?.runStart?.mode === 'quest' ? recording.runStart.questId : undefined;
  useEffect(() => {
    setQuestRun(undefined);
    if (!questRunId) return;
    let active = true;
    void apiClient
      .getQuest(questRunId)
      .then((detail) => active && setQuestRun(detail))
      // Offline the HUD just doesn't list the stops; the server still checks them.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [questRunId]);
  // Which Social sub-screen to land on. A friend-request notice on Profile has
  // to be able to reach the friends list, which lives under Social.
  const [socialEntry, setSocialEntry] = useState<'feed' | 'friends'>('feed');
  /**
   * Which Profile sub-screen to land on. Home's bell and weekly goal open
   * theirs directly; a plain visit to Profile starts at the profile itself.
   */
  const [profileEntry, setProfileEntry] = useState<
    'profile' | 'notifications' | 'settings' | 'privacy' | 'goals'
  >('profile');
  /** Start would unmount a Profile sub-screen and lose its draft, so only the overview offers it. */
  const [profileOverview, setProfileOverview] = useState(false);
  const leaveGoals = useCallback(() => {
    setProfileEntry('profile');
    setActiveTab('Home');
  }, []);
  const [storageAttempt, retryStorage] = useReducer((attempt: number) => attempt + 1, 0);
  /** This phone's key can't open the saved run data, so retrying won't help. */
  const [storageLocked, setStorageLocked] = useState(false);
  /**
   * A friend's invite link, opened from outside the app. Kept until the reader
   * is signed in, so a link opened before sign-up still works afterwards.
   */
  const [pendingInvite, setPendingInvite] = useState<string>();
  const [healthPermissionsShown, setHealthPermissionsShown] = useState(false);
  useEffect(() => {
    const take = (url: string | null) => {
      const token = inviteTokenFromUrl(url);
      if (token) setPendingInvite(token);
      // A watch-brand sign-in coming back (ADR-0020 5c): "Watches and devices" finishes it.
      const brand = WEARABLES_ENABLED ? brandReturnFromUrl(url) : undefined;
      if (brand) brandReturns.put(brand);
      // Health Connect asking why TURFR wants access (ADR-0020 4d; MainActivity).
      if (WEARABLES_ENABLED && isHealthPermissionsLink(url)) setHealthPermissionsShown(true);
    };
    void Linking.getInitialURL()
      .then(take)
      .catch(() => undefined);
    const subscription = Linking.addEventListener('url', (event) => take(event.url));
    return () => subscription.remove();
  }, []);

  /**
   * Register this device for push once an account is known.
   *
   * Best-effort and never awaited by anything the user is waiting on: push is
   * an extra, the durable inbox already holds every notification, and a
   * provider outage must not block sign-in (`push-registration.ts`).
   *
   * This is also where the Android 13+ notification permission is asked for,
   * which `gameplay.md` requires to happen in context — the context being an
   * account that now has an inbox, rather than a cold first launch.
   */
  const claimPushAddress = useCallback((freshSignIn = false) => {
    void registerForPush({
      api: apiClient,
      source: nativePushTokenSource,
      store: pushRegistrationStore,
      freshSignIn
    });
  }, []);
  const restoreAccountRecording = useCallback(
    async (scope: string, session: StoredAuthSession): Promise<boolean> => {
      // A late initial launch must not supersede a newer sign-in.
      if (!authStorage.isCurrent(session)) return false;
      const attempt = ++recoveryAttempt.current;
      const recovered = await activityRecorder.recoverPaused(scope, new Date().toISOString());
      const current = await authStorage.readCurrent();
      if (
        !authStorage.isCurrent(session) ||
        !current ||
        !acceptsAccountRecovery({
          attempt,
          newestAttempt: recoveryAttempt.current,
          capturedGeneration: session.generation,
          currentGeneration: current.generation,
          capturedAccountId: scope,
          currentAccountId: accountIdFromSession(current)
        })
      )
        return false;
      setAccountId(scope);
      setRecording(recovered);
      if (recovered) dispatchActivityRoute({ type: 'restore-recording', origin: { kind: 'home' } });
      return true;
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    setInitializationState('loading');
    void (async () => {
      try {
        await Promise.all([activityQueue.initialize(), activityRecorder.initialize()]);
        // Never restore a session interrupted during sign-out.
        const pending = await activityQueue.pendingLogout();
        if (pending) {
          if (mounted) setSignOutTarget(pending.clearAccountId);
          return;
        }

        if (BackgroundFetch) {
          try {
            const status = await BackgroundFetch.getStatusAsync();
            if (
              status === BackgroundFetch.BackgroundFetchStatus.Available ||
              status === BackgroundFetch.BackgroundFetchStatus.Restricted
            ) {
              await BackgroundFetch.registerTaskAsync(BACKGROUND_SYNC_TASK, {
                minimumInterval: 15 * 60, // 15 minutes
                stopOnTerminate: false,
                startOnBoot: true
              });
            }
          } catch (error) {
            console.warn('Failed to register background sync task:', error);
          }
        }

        const session = await authStorage.readCurrent();
        if (!session) return;
        const scope = accountIdFromSession(session);
        await activityRecorder.rekeyLegacyScopes(scope, legacyAccountScopesFor(session));
        // M1 keeps acquisition in memory; discard only legacy pre-route rows after account scope is known.
        await activityRecorder.discardLegacyPreparation(scope);
        if (!mounted || !(await restoreAccountRecording(scope, session))) return;
        // A restored session re-registers: a provider token can be rotated by
        // the OS while the app is closed, and a stale address is a silent hole
        // in delivery rather than an error anybody sees.
        claimPushAddress();
        dispatch({ type: 'restoreSession' });
      } catch (error) {
        console.error('Unable to initialize encrypted activity storage', error);
        if (mounted) {
          setStorageLocked(error instanceof LocalDataLockedError);
          setInitializationState('storage-failure');
        }
      } finally {
        if (mounted)
          setInitializationState((state) => (state === 'storage-failure' ? state : 'ready'));
      }
    })();
    return () => {
      mounted = false;
    };
  }, [claimPushAddress, restoreAccountRecording, storageAttempt]);

  const finishSession = useCallback(() => {
    apiClient.clearReadCache();
    safetyShareSender.clear();
    setActiveTab(landingTab);
    setProfileEntry('profile');
    setSelectedQuest(undefined);
    dispatchActivityRoute({ type: 'logout' });
    setFocus('none');
    setRouteGuide(undefined);
    setHomeLoop(undefined);
    setRecording(undefined);
    setStoryOpen(false);
    setAccountId(undefined);
    setRunner(undefined);
    setSignOutTarget(undefined);
    setAccountDeleted(false);
    dispatch({ type: 'logoutComplete' });
  }, []);
  // The message says this phone has been cleared, so it waits for the cleanup.
  const finishDeletion = useCallback(() => {
    finishSession();
    Alert.alert(DELETION_DONE_TITLE, DELETION_DONE_MESSAGE);
  }, [finishSession]);
  const signOut = useCallback((clearAccountId: string | null) => {
    setSignOutTarget((current) => (current === undefined ? clearAccountId : current));
    // Hide the account and stop starting work for it, including on a failed wipe.
    recoveryAttempt.current++;
    safetyShareSender.clear();
    setAccountId(undefined);
  }, []);
  const expireSession = useCallback(() => signOut(null), [signOut]);
  // Agreeing to changed legal text: "Who sees your runs?" (M9 9.27) when the
  // text the account agreed to predates runs being visible, otherwise "We
  // updated our terms". Unknown never blocks the app.
  // `checking` holds Home back until the answer is in, so Home never shows for
  // a moment before the prompt replaces it. Capped, so a phone with no
  // signal still opens the app (offline-first).
  const [legalPrompt, setLegalPrompt] = useState<LegalPrompt | 'checking'>('none');
  const runsPrompt = legalPrompt !== 'none';
  useEffect(() => {
    if (onboarding.step !== 'complete' || !accountId) {
      setLegalPrompt('none');
      return;
    }
    let active = true;
    setLegalPrompt('checking');
    const giveUp = setTimeout(() => {
      if (active) setLegalPrompt((current) => (current === 'checking' ? 'none' : current));
    }, LEGAL_CHECK_WAIT_MS);
    void needsLegalPrompt(apiClient).then((needed) => {
      if (active) setLegalPrompt((current) => (current === 'checking' ? needed : current));
    });
    return () => {
      active = false;
      clearTimeout(giveUp);
    };
  }, [onboarding.step, accountId]);
  // The guided tour (M9 9.25): once per account after sign-up, after "Who
  // sees your runs?", and again from Settings.
  const [tour, setTour] = useState<TourState>();
  const tourBlurTarget = useRef<View>(null);
  const [runOpen, setRunOpen] = useState(false);
  useEffect(() => {
    if (onboarding.step !== 'complete' || !accountId || runsPrompt) return;
    let active = true;
    void shouldStartTour(accountId).then((start) => {
      if (active && start) setTour({ index: 0 });
    });
    return () => {
      active = false;
    };
  }, [onboarding.step, accountId, runsPrompt]);
  const tourAction = useCallback(
    (action: TourAction) =>
      setTour((current) => {
        if (!current) return current;
        const next = tourReducer(current, action);
        if (next !== 'done') return next;
        if (accountId) void tourStore().markDone(accountId);
        return undefined;
      }),
    [accountId]
  );
  if (signOutTarget !== undefined)
    return (
      <LogoutScreen
        clearAccountId={signOutTarget}
        start={accountDeleted ? sessionLogout.startAfterDeletion : sessionLogout.start}
        onComplete={accountDeleted ? finishDeletion : finishSession}
      />
    );
  if (initializationState === 'loading') return <GlassScreen edges={['top']} />;
  if (initializationState === 'storage-failure')
    return (
      <GlassScreen edges={['top']}>
        <StorageRecovery
          canStartFresh={storageLocked}
          onRetry={retryStorage}
          onStartFresh={async () => {
            await activityRecorder.eraseLocalData();
            await activityQueue.eraseLocalData();
            retryStorage();
          }}
        />
      </GlassScreen>
    );
  // An invite or changed terms waits while a run is being set up or recorded:
  // taking over the screen would stop the run's GPS.
  const interruptible = mayInterrupt(activityRoute, recording?.state);
  // Before sign-in matters: Health Connect may open this for someone signed out.
  if (healthPermissionsShown)
    return (
      <GlassScreen>
        <FocusedScrollShell>
          <HealthPermissionsInfo
            privacyUrl={apiClient.legalPageUrl('privacy')}
            onClose={() => setHealthPermissionsShown(false)}
          />
        </FocusedScrollShell>
      </GlassScreen>
    );
  // `Onboarding` advances to complete immediately after authentication; wait
  // for its account-scoped recorder recovery rather than exposing a new run.
  if (accountRecoveryPending(onboarding.step === 'complete', accountId))
    return <GlassScreen edges={['top']} />;
  if (
    showInviteSheet({
      pendingInvite,
      signedIn: Boolean(accountId),
      onboardingComplete: onboarding.step === 'complete',
      recordingRun: Boolean(recording)
    }) &&
    accountId &&
    pendingInvite &&
    interruptible
  )
    return (
      <GlassScreen>
        <FocusedScrollShell>
          <InviteAcceptSheet
            api={apiClient}
            token={pendingInvite}
            onClose={() => setPendingInvite(undefined)}
          />
        </FocusedScrollShell>
      </GlassScreen>
    );
  if (onboarding.step === 'complete' && accountId && legalPrompt === 'checking' && interruptible)
    return <GlassScreen edges={['top']} />;
  if (
    onboarding.step === 'complete' &&
    accountId &&
    legalPrompt !== 'none' &&
    legalPrompt !== 'checking' &&
    interruptible
  )
    return (
      <GlassScreen>
        <FocusedScrollShell>
          <RunsSharingPrompt
            api={apiClient}
            kind={legalPrompt}
            onDone={() => setLegalPrompt('none')}
            onSignOut={expireSession}
          />
        </FocusedScrollShell>
      </GlassScreen>
    );
  if (onboarding.step !== 'complete')
    return (
      <Onboarding
        state={onboarding}
        dispatch={dispatch}
        api={apiClient}
        onAuthenticated={(session) => {
          const scope = accountIdFromSession(session);
          void (async () => {
            const current = await authStorage.readCurrent();
            if (!current || accountIdFromSession(current) !== scope) return;
            if (await restoreAccountRecording(scope, current)) claimPushAddress(true);
          })().catch(() => setInitializationState('storage-failure'));
        }}
      />
    );

  // The recorder still writes an explicit mode for compatibility. A normal
  // run can contain a loop, but only starting from a quest can earn its stops.
  const openActivity = (
    origin: 'home' | 'quests' | 'map' | 'social' | 'profile' | 'quest-detail',
    start: RunStart = TURF_RUN
  ) => {
    const capturedOrigin =
      origin === 'quest-detail' && selectedQuest
        ? { kind: 'quest-detail' as const, quest: selectedQuest }
        : { kind: origin as 'home' | 'quests' | 'map' | 'social' | 'profile' };
    dispatchActivityRoute({ type: 'start-run', origin: capturedOrigin, start });
    setSelectedQuest(undefined);
  };
  /** Start from a tab: never along a route picked earlier. */
  const startFrom = (tab: 'home' | 'social' | 'profile') => {
    setRouteGuide(undefined);
    // Cancel comes back to the overview, not to the inbox the bell opened earlier.
    setProfileEntry('profile');
    openActivity(tab);
  };
  const openStory = () => setStoryOpen(true);
  // Finishing or skipping both count as seen: it never plays itself twice.
  const closeStory = () => {
    setStoryOpen(false);
    if (accountId) void markTurfStorySeen(accountId);
  };
  const exitActivity = () => {
    const origin = routeOrigin(activityRoute);
    dispatchActivityRoute({ type: 'exit' });
    setRecording(undefined);
    setRouteGuide(undefined);
    if (origin) {
      const destination = activityOriginReturn(origin);
      setActiveTab(destination.activeTab);
      setFocus(destination.focus);
      setSelectedQuest(destination.selectedQuest);
    } else {
      setActiveTab('Home');
    }
  };
  const origin = routeOrigin(activityRoute);
  const originLabel =
    origin?.kind === 'quest-detail'
      ? origin.quest.title
      : origin?.kind === 'quests'
        ? 'Quests'
        : origin
          ? activityOriginReturn(origin).activeTab
          : undefined;
  const shell = selectAppShell({
    activityRoute: activityRoute.screen,
    hasRecording: Boolean(recording),
    hasSelectedQuest: Boolean(selectedQuest),
    liveInteractive: Boolean(
      recording && ['active', 'resumed', 'paused'].includes(recording.state)
    ),
    focus,
    mapInteractive:
      activeTab === 'Run' &&
      !selectedQuest &&
      focus === 'none' &&
      activityRoute.screen === 'idle' &&
      !recording
  });
  const content =
    recording && accountId ? (
      <ActivityRecording
        api={apiClient}
        session={recording}
        accountId={accountId}
        safetyShares={recordingShares}
        {...(routeGuide ? { guide: routeGuide } : {})}
        {...(questRun ? { quest: questRun } : {})}
        onOpenMap={(runId) => {
          exitActivity();
          openTurf(runId);
        }}
        onChange={(session) => {
          if (session?.state === 'completed-local') {
            profileCache?.runs.invalidate();
            profileCache?.progression.invalidate();
            dispatchActivityRoute({ type: 'recording-finished' });
            // `product.md`: the engine learns from completed runs. Best effort
            // and never blocking - a lost event costs a ranking hint, and the
            // run is already saved locally either way.
            if (routeGuide)
              void apiClient
                .sendRouteSuggestionFeedback(routeGuide.routeId, 'completed')
                .catch(() => undefined);
          }
          setRecording(session);
        }}
        onExit={exitActivity}
        onDeleted={() => profileCache?.runs.invalidate()}
        sync={activitySync}
      />
    ) : activityRoute.screen === 'prepare' && accountId ? (
      <RunMapScreen
        homeZone={{ api: apiClient, store: persistentHomeZoneStore, onZonesChanged: refreshRuns }}
        preparation={{
          accountId,
          start: activityRoute.start,
          ...(activityRoute.origin.kind === 'quest-detail'
            ? { questTitle: activityRoute.origin.quest.title }
            : {}),
          ...(originLabel ? { originLabel } : {}),
          ...(routeGuide ? { guide: routeGuide } : {}),
          onChange: (session) => {
            dispatchActivityRoute({ type: 'recording-active' });
            setRecording(session);
          },
          onExit: exitActivity
        }}
      />
    ) : focus === 'route-preview' ? (
      <RoutePreviewScreen
        api={apiClient}
        {...(homeLoop ? { preferredRouteId: homeLoop.suggestion.id } : {})}
        onPreviewChange={setHomeLoop}
        onUseRoute={(guide) => {
          setRouteGuide(guide);
          setFocus('none');
          openActivity('home');
        }}
        onStartWithout={() => {
          // Not a decline: passing on a route today is not rejecting one.
          setRouteGuide(undefined);
          setFocus('none');
          openActivity('home');
        }}
        onBack={() => setFocus('none')}
        onSessionExpired={expireSession}
      />
    ) : selectedQuest ? (
      <QuestDetailScreen
        api={apiClient}
        quest={selectedQuest}
        onBack={() => setSelectedQuest(undefined)}
        onStart={(start) => openActivity('quest-detail', start)}
      />
    ) : focus === 'quests' ? (
      <ExploreScreen
        api={apiClient}
        onSelectQuest={setSelectedQuest}
        onStart={() => openActivity('quests')}
        onBack={() => setFocus('none')}
        onSessionExpired={expireSession}
      />
    ) : focus === 'challenges' ? (
      <PlayScreen
        api={apiClient}
        accountId={accountId}
        initialScreen="play"
        onOpenRunner={setRunner}
        onBack={() => setFocus('none')}
        onSessionExpired={expireSession}
      />
    ) : activeTab === 'Home' ? (
      <HomeScreen
        onOpenClaim={openTurf}
        api={apiClient}
        onStart={() => startFrom('home')}
        onOpenFriends={() => {
          setSocialEntry('feed');
          setActiveTab('Social');
        }}
        onOpenGoals={() => {
          setProfileEntry('goals');
          setActiveTab('Profile');
        }}
        onOpenChallenges={() => setFocus('challenges')}
        onOpenQuests={() => setFocus('quests')}
        onSelectQuest={setSelectedQuest}
        onOpenMap={() => openTurf()}
        onOpenNotifications={() => {
          setProfileEntry('notifications');
          setActiveTab('Profile');
        }}
        onOpenPrivacy={() => {
          setProfileEntry('privacy');
          setActiveTab('Profile');
        }}
        onOpenProfile={() => {
          setProfileEntry('profile');
          setActiveTab('Profile');
        }}
        onSessionExpired={expireSession}
      />
    ) : activeTab === 'Run' ? (
      turf ? (
        MAP_SLOT
      ) : (
        <RunMapScreen onStart={() => openActivity('map')} onOpenTurf={() => openTurf()} />
      )
    ) : activeTab === 'Social' ? (
      <PlayScreen
        key={socialEntry}
        api={apiClient}
        accountId={accountId}
        initialScreen={socialEntry === 'friends' ? 'friends' : 'social'}
        onOpenRunner={setRunner}
        onSessionExpired={expireSession}
      />
    ) : (
      <>
        <ProfileScreen
          key={profileEntry}
          api={apiClient}
          cache={profileCache}
          accountId={accountId}
          initialScreen={profileEntry}
          onLeaveGoals={leaveGoals}
          onOverviewChange={setProfileOverview}
          onLogout={() => signOut(accountId ?? null)}
          onAccountDeleted={() => {
            setAccountDeleted(true);
            signOut(accountId ?? null);
          }}
          onSessionExpired={expireSession}
          onReplayTour={() => setTour({ index: 0 })}
          onStartRun={openRunMap}
          onNavigate={(target) => {
            // Friend requests open the friends list inside Social; challenges
            // and quests open over Home (`NOTIFICATION_TARGET_FOCUS`).
            setSocialEntry(target === 'friends' ? 'friends' : 'feed');
            setFocus(NOTIFICATION_TARGET_FOCUS[target]);
            if (target === 'map') openTurf();
            else setActiveTab(NOTIFICATION_TARGET_TAB[target]);
          }}
        />
      </>
    );

  const mapShown = content === MAP_SLOT;
  // Glass everywhere except over a map, where panels must stay solid (ADR-0026).
  const glass = !mapShown && (shell === 'tab-scroll' || shell === 'focused-scroll');

  return (
    <ForceTheme>
      <SafeAreaView
        edges={isTabBarVisible(shell) ? ['top'] : ['top', 'bottom']}
        style={styles.screen}
      >
        {/* Here rather than inside the screen, so it also fills the status bar. */}
        {glass && <GlowBackdrop faint={shell === 'tab-scroll' && activeTab === 'Home'} />}
        <RunDetailProvider
          renderDetail={(props) => (
            <RunDetailScreen
              {...props}
              api={apiClient}
              onDelete={() => activitySync.deleteRemote(accountId!, props.run.item.id)}
            />
          )}
          onOpenChange={setRunOpen}
        >
          <MapCreditCovered.Provider value={Boolean(tour || runOpen || runner || storyOpen)}>
            {/* What the tour's panels blur on Android (M9 9.23). */}
            <BlurTargetView
              ref={tourBlurTarget}
              style={[styles.screen, glass && keepAliveStyles.clear]}
              // Android has no accessibilityViewIsModal: hide the app from
              // TalkBack while the tour is over it (found on a phone, M9 9.29).
              importantForAccessibility={tour || runOpen || runner ? 'no-hide-descendants' : 'auto'}
              accessibilityElementsHidden={Boolean(runner)}
            >
              {/* Recording needs its own map. Release Turf as soon as a run starts. */}
              {accountId &&
              !recording &&
              activityRoute.screen !== 'prepare' &&
              (activeTab !== 'Run' || mapShown) ? (
                <TurfTabRetention key={accountId} visible={mapShown}>
                  <View
                    style={mapShown ? keepAliveStyles.shown : keepAliveStyles.hidden}
                    importantForAccessibility={mapShown ? 'auto' : 'no-hide-descendants'}
                  >
                    <FocusedFlexShell fullBleed>
                      <TurfScreen
                        api={apiClient}
                        visible={mapShown}
                        onOpenRunner={setRunner}
                        {...(turf?.runId ? { requestedRunId: turf.runId } : {})}
                        onBackToRun={openRunMap}
                        accountId={accountId}
                        onOpenRun={() => openActivity('map')}
                        onClaimed={() => {
                          profileCache?.turf.invalidate();
                          profileCache?.progression.invalidate();
                          profileCache?.runs.invalidate();
                        }}
                        onOpenProfile={() => {
                          setProfileEntry('profile');
                          setActiveTab('Profile');
                        }}
                        onSessionExpired={expireSession}
                        onOpenStory={openStory}
                        storyBlocked={Boolean(tour)}
                      />
                    </FocusedFlexShell>
                  </View>
                </TurfTabRetention>
              ) : null}
              <SurfaceScope glass={glass}>
                {mapShown ? null : shell === 'tab-scroll' ? (
                  <TabScrollShell>{content}</TabScrollShell>
                ) : shell === 'tab-map' || shell === 'focused-map' ? (
                  <FocusedFlexShell fullBleed>{content}</FocusedFlexShell>
                ) : shell === 'focused-scroll' ? (
                  <FocusedScrollShell>{content}</FocusedScrollShell>
                ) : (
                  <FocusedFlexShell>{content}</FocusedFlexShell>
                )}
              </SurfaceScope>
              {/* Once each time the app starts; after that no map shows it (ADR-0031). */}
              {isTabBarVisible(shell) && activeTab !== 'Run' && (
                <MapCredit bottom={dockClearance(insets.bottom)} />
              )}
              {isTabBarVisible(shell) && (
                <TabBar
                  activeTab={activeTab}
                  avatarKey={tabAvatar}
                  // Run has its own start button, on the map.
                  onStart={
                    activeTab === 'Run' || (activeTab === 'Profile' && !profileOverview)
                      ? undefined
                      : () =>
                          startFrom(
                            activeTab === 'Social'
                              ? 'social'
                              : activeTab === 'Profile'
                                ? 'profile'
                                : 'home'
                          )
                  }
                  onChange={(tab) => {
                    setSelectedQuest(undefined);
                    setFocus('none');
                    setRouteGuide(undefined);
                    if (tab !== 'Social') setSocialEntry('feed');
                    if (tab !== 'Profile') setProfileEntry('profile');
                    dispatchActivityRoute({ type: 'select-tab' });
                    if (tab === 'Run') openRunMap();
                    else setActiveTab(tab);
                  }}
                />
              )}
            </BlurTargetView>
          </MapCreditCovered.Provider>
          {runner && (
            <View
              style={StyleSheet.absoluteFill}
              importantForAccessibility={runOpen ? 'no-hide-descendants' : 'auto'}
            >
              <RunnerProfileSheet
                key={runner.username}
                api={apiClient}
                {...runner}
                onClose={() => setRunner(undefined)}
              />
            </View>
          )}
          {tour ? (
            <TutorialOverlay
              blurTarget={tourBlurTarget}
              state={tour}
              onAction={tourAction}
              activeTab={activeTab}
              onShowTab={(tab) => {
                dispatchActivityRoute({ type: 'select-tab' });
                setActiveTab(tab);
              }}
            />
          ) : null}
          {storyOpen ? (
            <View style={StyleSheet.absoluteFill}>
              <TurfStoryScreen
                onDone={closeStory}
                onStartRun={() => {
                  closeStory();
                  openActivity('map');
                }}
              />
            </View>
          ) : null}
        </RunDetailProvider>
      </SafeAreaView>
    </ForceTheme>
  );
}
