import * as Location from 'expo-location';
import { space } from '@runsphere/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import { MaskReveal } from '../components/MaskReveal';
import { BottomSheet } from '../components/BottomSheet';
import type { LngLat } from '@maplibre/maplibre-react-native';
import type { Geometry } from 'geojson';
import { linesFromGeometry } from './run-detail-layout-model';
import { runShareCard } from './run-share-model';
import { RunShareSheet } from './RunShareSheet';
import { activityRecorder } from '../activity-recorder.native';
import {
  canTransition,
  LIVE_SAMPLE_PAGE_SIZE,
  type ActivitySession,
  type RecordedLocationSample,
  type RecordingState
} from '../activity-recorder-core';
import {
  isSyntheticLocationEnabled,
  recordingLocationAdapter,
  runRecordingLocationAdapter
} from '../location-adapter';
import { ACQUISITION_TIMEOUT_MS, type AcquisitionState } from '../activity-acquisition';
import {
  acquisitionStatusCopy,
  beginPreparationAcquisition,
  preparationFix,
  preparationTimeout
} from '../activity-preparation-model';
import {
  getRecordingLocationPermissionState,
  type RecordingLocationPermissionState
} from '../location-permission';
import {
  applyAuthenticationResult,
  applyDeviceCapability,
  beginVerification,
  idleVerificationGate,
  isVerificationBusy,
  isVerificationWarning,
  mayStartRecording,
  verificationError,
  verificationStatusCopy,
  type RunVerificationGate
} from '../run-verification';
import { deviceAuthenticator, verificationDeviceStore } from '../run-verification.native';
import { type createActivitySyncCoordinator } from '../activity-sync';
import type { ActivityDetail } from '../api-client';
import type { SafetyShareSender } from '../safety-share-sender';
import {
  activityResultPresentation,
  rejectedRunLead,
  calculatedPace,
  derivedResultRouteLayers,
  derivedRouteCenter,
  resultRouteBounds,
  VERIFYING_RUN_TITLE
} from './activity-results-model';
import { resultsHudMode, runSourceLabel } from './run-import-model';
import { LoopCallout } from '../components/LoopCallout';
import { PrimaryButton } from '../components/primitives';
import { useLoopGuidance } from '../components/useLoopGuidance';
import type { LoopGuidanceCue } from '../loop-guidance';
import { haptic } from '../haptics';
import { claimableRunId } from './territory-claim-model';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { MapSurface } from '../maps/MapSurface';
import {
  liveRouteLayers,
  liveDurationSeconds,
  runClockSeconds,
  provisionalPace
} from './live-activity-model';
import {
  appendLiveProjection,
  classifyLiveProjectionGps,
  createLiveProjection,
  liveProjectionLoopFeedback,
  liveProjectionSamplesForClock,
  ownsLiveProjection,
  yieldLiveProjectionPage,
  type LiveProjectionIdentity
} from './live-projection-model';
import { ROUTE_GUIDE_CAPTION, routeGuideLayers, type RouteGuide } from './route-preview-model';
import { ghostCard, ghostLayers, type GhostRun } from './ghost-race-model';
import type { RunStart } from '../run-start';
import type { QuestDetail } from '@runsphere/contracts';
import {
  MODE_LABEL,
  canClaim,
  countedNext,
  fallbackNote,
  hudModeOf,
  livePanels,
  pendingCopy,
  prepareCopy,
  resultCopy
} from './run-mode-hud-model';
import {
  appendQuestStopsProjection,
  createIncrementalQuestStopsProjection
} from './quest-stops-model';
import { liveQuestPins, questMapLayers, questSecondsLeft } from './quest-map-model';
import { LiveRunChips, liveRunContext, LiveRunPanel } from './LiveRunHud';
import { QuestStopMarkers } from './QuestStopMarkers';
import { runMetricsPanel, type RunMetricsPanel } from './run-metrics-preview-model';
import { TEXT_TAP_SLOP } from '../components/touch';
import { HEART_RATE_STRAP_ENABLED } from '../launch-features';
import { heartRateStrap, strapStore } from '../heart-rate-strap';
import { useStrapDuringRun } from '../heart-rate-strap-live';
import { liveStrapLine } from './heart-rate-strap-screen-model';

export function ActivityPreparation({
  accountId,
  start,
  originLabel,
  questTitle,
  rivalName,
  guide,
  onChange,
  onExit
}: {
  accountId: string;
  /** The mode the run is recorded as; written once with the local session. */
  start: RunStart;
  originLabel?: string;
  /** Named on a Quest run's prepare card, so the runner knows which quest counts. */
  questTitle?: string;
  /** Named on a Ghost Race's prepare card. */
  rivalName?: string;
  /** Named here so nobody starts a run wondering whether their choice took. */
  guide?: RouteGuide;
  onChange: (session: ActivitySession) => void;
  onExit: () => void;
}) {
  const styles = useAppStyles();
  const [permission, setPermission] = useState<RecordingLocationPermissionState>('unrequested');
  const [acquisition, setAcquisition] = useState<AcquisitionState>();
  const [countdown, setCountdown] = useState<number>();
  const [message, setMessage] = useState<string>();
  const [gate, setGate] = useState<RunVerificationGate>(idleVerificationGate);
  /**
   * The verification the run will carry, held in a ref because
   * `activateAfterGate` runs from a location callback and must not depend on a
   * state update having been applied by then.
   */
  const verification = useRef<RunVerificationGate['verification']>(undefined);
  const mounted = useRef(false);
  const starting = useRef(false);
  const activationStarted = useRef(false);
  const acquisitionState = useRef<AcquisitionState | undefined>(undefined);
  const acquisitionGeneration = useRef(0);
  const subscription = useRef<Location.LocationSubscription | undefined>(undefined);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cleanup = () => {
    acquisitionGeneration.current += 1;
    subscription.current?.remove();
    subscription.current = undefined;
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = undefined;
  };
  const showAcquisition = (next: AcquisitionState) => {
    acquisitionState.current = next;
    setAcquisition(next);
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cleanup();
    };
  }, []);
  useEffect(() => {
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || (permission !== 'blocked' && permission !== 'approximate')) return;
      void Location.getForegroundPermissionsAsync()
        .then((current) => {
          if (!mounted.current) return;
          const next = getRecordingLocationPermissionState(current);
          setPermission(next);
          if (next === 'precise') setMessage(undefined);
        })
        .catch(() => mounted.current && setPermission('failure'));
    });
    return () => appState.remove();
  }, [permission]);

  const cancelAcquiring = () => {
    cleanup();
    activationStarted.current = false;
    setCountdown(undefined);
    if (acquisitionState.current)
      showAcquisition({ ...acquisitionState.current, status: 'cancelled' });
    starting.current = false;
  };
  const activateAfterGate = async () => {
    if (!mounted.current || !starting.current || activationStarted.current) return;
    activationStarted.current = true;
    cleanup();
    const now = new Date().toISOString();
    const id = `activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      // Deliberate M1 deviation: preparation remains in-memory until the acquisition gate passes.
      // No pre-route row or acquisition fix can enter recovery/history; legacy rows are discarded at init.
      await activityRecorder.create({
        id,
        accountId,
        // Running only (`product.md`, 2026-09-06). There is nothing to choose,
        // so nothing is threaded down here to be chosen.
        movementType: 'run',
        state: 'active',
        startedAt: now,
        updatedAt: now,
        lastHeartbeatAt: now,
        // Written once, with the row. The gate has already refused to reach
        // here on a failed or dismissed prompt, so an absent verification at
        // this point means the device had nothing to ask.
        ...(verification.current ? { verification: verification.current } : {}),
        runStart: start
      });
      const session = await activityRecorder.get(id, accountId);
      if (!mounted.current || !session) {
        await activityRecorder.remove(id, accountId);
        return;
      }
      onChange(session);
    } catch {
      if (mounted.current) {
        setPermission('failure');
        setCountdown(undefined);
        setAcquisition(undefined);
        setMessage("Your run couldn't start. Nothing was saved. Try again.");
      }
    } finally {
      activationStarted.current = false;
      starting.current = false;
    }
  };
  // The three GPS fixes belong to the warm-up only. Close the watcher
  // before counting down so late callbacks cannot start a second run.
  const countIn = () => {
    cleanup();
    const generation = acquisitionGeneration.current;
    const tick = (seconds: number) => {
      if (!mounted.current || generation !== acquisitionGeneration.current) return;
      if (AppState.currentState && AppState.currentState !== 'active') {
        cancelAcquiring();
        return;
      }
      if (seconds === 0) {
        void activateAfterGate();
        return;
      }
      setCountdown(seconds);
      timeout.current = setTimeout(() => tick(seconds - 1), 1000);
    };
    tick(3);
  };
  const beginAcquisition = async () => {
    const generation = ++acquisitionGeneration.current;
    const initial = beginPreparationAcquisition(Date.now(), isSyntheticLocationEnabled);
    showAcquisition(initial);
    setMessage(undefined);
    timeout.current = setTimeout(() => {
      if (!mounted.current || generation !== acquisitionGeneration.current) return;
      const current = acquisitionState.current;
      if (!current) return;
      const next = preparationTimeout(current, Date.now());
      showAcquisition(next);
      if (next.status === 'timed-out') {
        cleanup();
        starting.current = false;
        setMessage(
          "Couldn't get a clear GPS signal in 30 seconds. Nothing was saved. Try again outside."
        );
      }
    }, ACQUISITION_TIMEOUT_MS);
    try {
      const nextSubscription = await recordingLocationAdapter.subscribe((sample) => {
        if (!mounted.current || generation !== acquisitionGeneration.current) return;
        const current = acquisitionState.current;
        if (!current) return;
        const next = preparationFix(current, sample, Date.now());
        showAcquisition(next);
        if (next.status === 'ready') countIn();
        if (next.status === 'timed-out') {
          cleanup();
          starting.current = false;
          setMessage('GPS took too long. Nothing was saved. Try again outside.');
        }
      });
      if (!mounted.current || !starting.current || generation !== acquisitionGeneration.current) {
        nextSubscription.remove();
        return;
      }
      subscription.current = nextSubscription;
    } catch {
      if (!mounted.current || generation !== acquisitionGeneration.current) return;
      cleanup();
      starting.current = false;
      setPermission('failure');
      setMessage('We could not read your location. No route or distance was created. Try again.');
    }
  };
  /**
   * Ask the device who is here, before anything else happens.
   *
   * Runs ahead of the location permission and the GPS gate on purpose: the
   * acquisition gate may take thirty seconds, and telling somebody their
   * verification failed only after they have stood still for all of it would
   * be a poor arrangement of the same two checks. It also puts the OS prompt
   * where the tap was.
   */
  const runVerification = async (): Promise<RunVerificationGate> => {
    setGate(beginVerification());
    try {
      const deviceId = await verificationDeviceStore.deviceId();
      const capability = await deviceAuthenticator.capability();
      if (!mounted.current) return verificationError();
      const checked = applyDeviceCapability(capability, new Date().toISOString(), deviceId);
      if (mounted.current) setGate(checked);
      if (checked.status !== 'prompting') return checked;
      const result = await deviceAuthenticator.authenticate();
      // Stamped when the prompt was answered, not when it was raised: the
      // server checks this against the run's start time.
      const settled = applyAuthenticationResult(
        result,
        capability,
        new Date().toISOString(),
        deviceId
      );
      if (mounted.current) setGate(settled);
      return settled;
    } catch {
      const failed = verificationError();
      if (mounted.current) setGate(failed);
      return failed;
    }
  };
  const begin = async () => {
    if (starting.current) return;
    starting.current = true;
    setMessage(undefined);
    const verified = await runVerification();
    if (!mounted.current) return;
    if (!mayStartRecording(verified)) {
      // The gate's own copy already says what happened and that no route was
      // created; repeating it in `message` would show the same sentence twice.
      starting.current = false;
      return;
    }
    verification.current = verified.verification;
    setPermission('requesting');
    try {
      const current = await Location.getForegroundPermissionsAsync();
      if (!mounted.current) return;
      const currentState = getRecordingLocationPermissionState(current);
      const response =
        currentState === 'precise' ? current : await Location.requestForegroundPermissionsAsync();
      const next = getRecordingLocationPermissionState(response);
      if (!mounted.current) return;
      setPermission(next);
      if (next !== 'precise') {
        starting.current = false;
        setMessage(
          next === 'approximate'
            ? 'TURFR needs precise location to map your run. Nothing was saved.'
            : 'Location was not granted. No route or distance was created.'
        );
        return;
      }
      await beginAcquisition();
    } catch {
      starting.current = false;
      if (mounted.current) {
        setPermission('failure');
        setMessage(
          'We could not check location permission. No route or distance was created. Try again.'
        );
      }
    }
  };
  // The tap that opened this route is the start request. A re-render,
  // permission change or dismissed device prompt must never retry it.
  useEffect(() => {
    void begin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const retry = () => {
    cleanup();
    acquisitionState.current = undefined;
    activationStarted.current = false;
    starting.current = false;
    // A retry re-verifies. The person is being asked to start a run again, and
    // a verification is evidence about one start, not a pass for the session.
    setGate(idleVerificationGate);
    verification.current = undefined;
    void begin();
  };
  const isAcquiring = acquisition?.status === 'acquiring';
  const isActivating = acquisition?.status === 'ready';
  const needsSettings = permission === 'blocked' || permission === 'approximate';
  const verifying = isVerificationBusy(gate);
  const verificationCopy = verificationStatusCopy(gate);
  const mode = hudModeOf(start);
  const copy = prepareCopy(mode, {
    ...(questTitle ? { questTitle } : {}),
    ...(rivalName ? { rivalName } : {})
  });
  return (
    <View style={styles.recordCard}>
      <Text style={styles.eyebrow}>{copy.eyebrow}</Text>
      <Text style={styles.recordTitle}>{copy.title}</Text>
      {copy.points.map((item) => (
        <Text key={item} style={styles.lead}>{`• ${item}`}</Text>
      ))}
      <Text style={styles.privateNote}>Your phone checks it’s you before the run starts.</Text>
      {originLabel && <Text style={styles.privateNote}>Started from {originLabel}</Text>}
      {guide && livePanels(mode).routeGuide && (
        <Text style={styles.privateNote}>
          {`Route guide: ${guide.name}, ${(guide.distanceMetres / 1_000).toFixed(1)} km. ${ROUTE_GUIDE_CAPTION}`}
        </Text>
      )}
      {countdown !== undefined && (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text style={styles.recordTitle}>{`Starting in ${countdown}`}</Text>
        </View>
      )}
      {verificationCopy && (
        <View
          style={[styles.notice, isVerificationWarning(gate) && styles.warningNotice]}
          accessibilityLiveRegion="polite"
        >
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>
              {isVerificationWarning(gate) ? 'Not verified' : 'Confirming it is you'}
            </Text>
            <Text style={styles.noticeCopy}>{verificationCopy}</Text>
          </View>
        </View>
      )}
      {isAcquiring && (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>Finding a clear GPS signal</Text>
            <Text style={styles.noticeCopy}>{acquisitionStatusCopy(acquisition)}</Text>
          </View>
        </View>
      )}
      {message && (
        <View style={[styles.notice, styles.warningNotice]} accessibilityLiveRegion="polite">
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>
              {needsSettings ? 'Location is blocked' : 'Location needs attention'}
            </Text>
            <Text style={styles.noticeCopy}>{message}</Text>
          </View>
        </View>
      )}
      {needsSettings ? (
        <PrimaryButton label="Open location settings" onPress={() => void Linking.openSettings()} />
      ) : (
        !verifying &&
        permission !== 'requesting' &&
        !isAcquiring &&
        !isActivating && (
          <PrimaryButton accessibilityLabel="Start run" label="Try again" onPress={retry} />
        )
      )}
      <Pressable
        hitSlop={TEXT_TAP_SLOP}
        accessibilityRole="button"
        onPress={() => {
          if (activationStarted.current) return;
          cancelAcquiring();
          onExit();
        }}
      >
        <Text style={styles.textButton}>{originLabel ? `Back to ${originLabel}` : 'Not now'}</Text>
      </Pressable>
    </View>
  );
}

export function ActivityRecording({
  session,
  accountId,
  guide: offeredGuide,
  ghost: offeredGhost,
  quest,
  onChange,
  onExit,
  onDeleted,
  onOpenMap,
  sync,
  safetyShares
}: {
  session: ActivitySession;
  accountId: string;
  /**
   * An accepted route suggestion, drawn as a static dashed reference
   * (`map-ux.md` 1.5). Going off it costs nothing and is not measured.
   */
  guide?: RouteGuide;
  /**
   * A ghost to race (`screens.md` LR.1). Unlike the guide it advances, because
   * it is a record of where somebody had got to at this point in *their* run.
   * It changes no rule: the loop is won on time whether it is on screen or not.
   */
  ghost?: GhostRun;
  /**
   * The quest a Quest run is for, with its stops, so the HUD can tick them
   * off as they're passed. Absent offline, when the list just isn't shown.
   */
  quest?: QuestDetail;
  onChange: (session: ActivitySession | undefined) => void;
  onExit: () => void;
  onDeleted?: (session: ActivitySession) => void;
  /** Opens the Map, where a Turf or Ghost Race run's ground is claimed. */
  onOpenMap?: (runId: string) => void;
  sync: ReturnType<typeof createActivitySyncCoordinator>;
  /** Sends this run's position to any safety share the runner has running. */
  safetyShares?: Pick<SafetyShareSender, 'refresh' | 'observer'>;
}) {
  const styles = useAppStyles();
  const { reduceMotion } = useAppTheme();
  const [current, setCurrent] = useState(session);
  const projectionGeneration = useRef(0);
  const initialIdentity: LiveProjectionIdentity = {
    accountId,
    activityId: session.id,
    generation: projectionGeneration.current
  };
  const [projection, setProjection] = useState(() => createLiveProjection(initialIdentity));
  const projectionRef = useRef(projection);
  const questProjection = useRef(
    quest ? createIncrementalQuestStopsProjection(quest.checkpoints) : undefined
  );
  const questReplayGeneration = useRef(0);
  const questReplaying = useRef(false);
  const questReplayRows = useRef<RecordedLocationSample[]>([]);
  const questRef = useRef(quest);
  questRef.current = quest;
  const [stops, setStops] = useState(() => questProjection.current?.rows);
  const [now, setNow] = useState(() => Date.now());
  const [cameraMode, setCameraMode] = useState<'follow' | 'free-pan'>('follow');
  const [recenterRequest, setRecenterRequest] = useState<{ id: number; coordinate: LngLat }>();
  const [subscriptionError, setSubscriptionError] = useState<string>();
  const [refreshError, setRefreshError] = useState<string>();
  const mounted = useRef(true);
  const showRefreshFailure = useCallback(() => {
    if (mounted.current)
      setRefreshError('Run progress could not refresh. Your saved route remains private.');
  }, []);
  const showActionFailure = useCallback((action: 'pause' | 'resume' | 'finish') => {
    if (!mounted.current) return;
    setRefreshError(
      action === 'pause'
        ? 'Pausing this run failed. Your saved route remains private.'
        : action === 'resume'
          ? 'Resuming this run failed. Your saved route remains private.'
          : 'Ending this run failed. Your saved route remains private.'
    );
  }, []);
  // The panel under the map opens compact, leaving the map the most room.
  const [largeStats, setLargeStats] = useState(false);
  // The ref refuses a second tap at once; the state dims the buttons.
  const controlBusy = useRef(false);
  const [busy, setBusy] = useState(false);
  const refreshGeneration = useRef(0);
  const refreshFlight = useRef<Promise<ActivitySession | undefined> | undefined>(undefined);
  const refreshPending = useRef(false);
  const refreshNeedsRebuild = useRef(false);
  const sessionRef = useRef({ id: session.id, accountId });
  sessionRef.current = { id: current.id, accountId };
  // Each mode shows only its own panels (M9 9.7). A guide or ghost handed in
  // for a run of another mode is ignored rather than drawn.
  const mode = hudModeOf(current.runStart);
  const panels = livePanels(mode);
  const guide = panels.routeGuide ? offeredGuide : undefined;
  const ghost = panels.ghost ? offeredGhost : undefined;

  const refresh = useCallback(
    async ({ full = false }: { full?: boolean } = {}): Promise<ActivitySession | undefined> => {
      if (session.serverOnly) return undefined;
      refreshPending.current = true;
      refreshNeedsRebuild.current ||= full;
      if (refreshFlight.current) return refreshFlight.current;
      const read = async (): Promise<ActivitySession | undefined> => {
        let result: ActivitySession | undefined;
        do {
          refreshPending.current = false;
          const rebuild = refreshNeedsRebuild.current;
          refreshNeedsRebuild.current = false;
          const generation = ++refreshGeneration.current;
          const identity = sessionRef.current;
          const projectionIdentity: LiveProjectionIdentity = {
            accountId: identity.accountId,
            activityId: identity.id,
            generation: rebuild
              ? ++projectionGeneration.current
              : projectionRef.current.identity.generation
          };
          const reset = rebuild || !ownsLiveProjection(projectionRef.current, projectionIdentity);
          let next = reset ? createLiveProjection(projectionIdentity) : projectionRef.current;
          if (reset) {
            projectionRef.current = next;
            setProjection(next);
            questProjection.current = questRef.current
              ? createIncrementalQuestStopsProjection(questRef.current.checkpoints)
              : undefined;
            setStops(questProjection.current?.rows);
          }
          const fresh = await activityRecorder.get(identity.id, identity.accountId);
          result = fresh;
          while (mounted.current && generation === refreshGeneration.current) {
            const rows = await activityRecorder.liveSamplePage(
              identity.id,
              identity.accountId,
              next.cursor
            );
            if (
              !mounted.current ||
              generation !== refreshGeneration.current ||
              identity.id !== sessionRef.current.id ||
              identity.accountId !== sessionRef.current.accountId
            )
              break;
            const applied = appendLiveProjection(next, rows);
            if (applied !== next) {
              next = applied;
              projectionRef.current = next;
              setProjection(next);
              if (questProjection.current) {
                questProjection.current = appendQuestStopsProjection(questProjection.current, rows);
                setStops(questProjection.current.rows);
              } else if (questReplaying.current) questReplayRows.current.push(...rows);
            }
            if (rows.length < LIVE_SAMPLE_PAGE_SIZE) break;
            // Recovery can have many pages; yield so location and controls stay responsive.
            await yieldLiveProjectionPage();
          }
          if (
            fresh &&
            mounted.current &&
            generation === refreshGeneration.current &&
            identity.id === sessionRef.current.id &&
            identity.accountId === sessionRef.current.accountId
          )
            setCurrent(fresh);
          if (mounted.current && generation === refreshGeneration.current)
            setRefreshError(undefined);
        } while (refreshPending.current && mounted.current);
        return result;
      };
      const flight = read()
        .catch(async (error: unknown) => {
          // A coalesced caller may have requested another pass while this one
          // failed. Preserve that signal for one fresh attempt rather than
          // dropping it with the rejected flight.
          if (refreshPending.current && mounted.current) {
            refreshPending.current = false;
            return read();
          }
          throw error;
        })
        .finally(() => {
          if (refreshFlight.current === flight) refreshFlight.current = undefined;
        });
      refreshFlight.current = flight;
      return flight;
    },
    [session.serverOnly]
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      refreshGeneration.current += 1;
    };
  }, []);
  // Quest detail can arrive after an offline/live run mounted. Replay bounded
  // immutable pages with native-loop yields; new GPS rows queue until replay
  // publishes so no arrival is lost between a page and the final state update.
  useEffect(() => {
    const generation = ++questReplayGeneration.current;
    questReplaying.current = false;
    if (!quest) {
      questProjection.current = undefined;
      setStops(undefined);
      questReplayRows.current = [];
      return;
    }
    const identity = projectionRef.current.identity;
    const pages = projectionRef.current.pages;
    questProjection.current = undefined;
    questReplayRows.current = [];
    questReplaying.current = true;
    void (async () => {
      let next = createIncrementalQuestStopsProjection(quest.checkpoints);
      for (const [index, page] of pages.entries()) {
        next = appendQuestStopsProjection(next, page.samples);
        if (index < pages.length - 1) await yieldLiveProjectionPage();
        if (generation !== questReplayGeneration.current || !mounted.current) return;
      }
      // A refresh may append while this effect yielded. Drain all queued rows
      // before publishing; afterwards normal refresh owns subsequent deltas.
      while (questReplayRows.current.length) {
        next = appendQuestStopsProjection(
          next,
          questReplayRows.current.splice(0, LIVE_SAMPLE_PAGE_SIZE)
        );
        if (questReplayRows.current.length) await yieldLiveProjectionPage();
        if (
          generation !== questReplayGeneration.current ||
          !mounted.current ||
          !ownsLiveProjection(projectionRef.current, identity)
        )
          return;
      }
      if (ownsLiveProjection(projectionRef.current, identity)) {
        questProjection.current = next;
        setStops(next.rows);
      }
      if (generation === questReplayGeneration.current) questReplaying.current = false;
    })();
    return () => {
      if (generation === questReplayGeneration.current) {
        questReplaying.current = false;
        questReplayGeneration.current += 1;
      }
    };
  }, [quest]);
  // Keyed on recording or not, never on the exact state: the first point after
  // a resume turns 'resumed' into 'active', and restarting the location
  // stream then could drop the points that follow.
  const recording = current.state === 'active' || current.state === 'resumed';
  // The cursor is committed-only and transitions never rewrite earlier samples,
  // so resumed -> active and pause/finish only need the delta. A different run
  // identity is rebuilt by its guard in refresh, not by a periodic full trace.
  useEffect(() => {
    void refresh().catch(() => {
      showRefreshFailure();
    });
  }, [current.state, refresh, showRefreshFailure]);
  // A strap stays connected through a pause; each point takes its latest reading.
  const strap = useStrapDuringRun({
    enabled: HEART_RATE_STRAP_ENABLED && !session.serverOnly,
    active: recording || current.state === 'paused',
    accountId,
    source: heartRateStrap,
    store: strapStore
  });
  const strapLine = liveStrapLine(strap.status, strap.bpm);
  const { bpmAt } = strap;
  useEffect(() => {
    let subscription: Location.LocationSubscription | undefined;
    let cancelled = false;
    if (recording) {
      // Which shares are running is read when recording starts or resumes, so a
      // share started on Safety before the run is picked up.
      const observeSafety = safetyShares?.observer();
      void safetyShares?.refresh();
      void runRecordingLocationAdapter
        .subscribe(async (sample) => {
          try {
            observeSafety?.(sample);
            await activityRecorder.appendSample(current.id, accountId, {
              ...sample,
              heartRateBpm: bpmAt(Date.parse(sample.recordedAt)) ?? null
            });
            if (!cancelled) await refresh();
          } catch {
            if (!cancelled) showRefreshFailure();
          }
        })
        .then((next) => {
          if (cancelled) next.remove();
          else subscription = next;
        })
        .catch(() => {
          if (!cancelled && mounted.current)
            setSubscriptionError(
              'Location updates could not start. Your saved route remains private; retry by pausing and resuming.'
            );
        });
    }
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [accountId, bpmAt, current.id, recording, refresh, safetyShares, showRefreshFailure]);
  useEffect(() => {
    if (!recording) return;
    // The clock ticks every second; the heartbeat and reread stay at five.
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    const interval = setInterval(() => {
      void activityRecorder
        .heartbeat(current.id, accountId, new Date().toISOString())
        .then(() => refresh())
        .catch(() => {
          showRefreshFailure();
        });
    }, 5_000);
    return () => {
      clearInterval(clock);
      clearInterval(interval);
    };
  }, [accountId, current.id, recording, refresh, showRefreshFailure]);

  // The saved state, not the one on screen: a point can turn 'resumed' into
  // 'active' after the last reread, and a transition from the wrong state is
  // silently not applied, so Pause or Finish would do nothing.
  const savedState = async (): Promise<RecordingState> =>
    (await activityRecorder.get(current.id, accountId))?.state ?? current.state;
  const transition = async (to: RecordingState) => {
    const from = await savedState();
    // A second tap, after the first already moved the run on.
    if (!canTransition(from, to)) {
      try {
        const fresh = await refresh();
        if (fresh) onChange(fresh);
      } catch {
        showRefreshFailure();
      }
      return;
    }
    try {
      await activityRecorder.transition(
        current.id,
        accountId,
        from,
        to,
        new Date().toISOString(),
        to === 'paused' ? 'manual' : undefined
      );
    } catch {
      showActionFailure(to === 'paused' ? 'pause' : 'resume');
      return;
    }
    try {
      const fresh = await refresh();
      if (fresh) onChange(fresh);
    } catch {
      showRefreshFailure();
    }
  };
  const finish = async () => {
    try {
      const at = new Date().toISOString();
      await activityRecorder.heartbeat(current.id, accountId, at);
      const from = await savedState();
      if (canTransition(from, 'finishing'))
        await activityRecorder.transition(current.id, accountId, from, 'finishing', at);
      await activityRecorder.transition(
        current.id,
        accountId,
        'finishing',
        'completed-local',
        new Date().toISOString()
      );
    } catch {
      showActionFailure('finish');
      return;
    }
    try {
      const fresh = await refresh();
      if (fresh) onChange(fresh);
    } catch {
      showRefreshFailure();
    }
  };
  // One control at a time, so Resume can't race a Finish that is still saving.
  const control = async (action: 'pause' | 'resume' | 'finish', run: () => Promise<void>) => {
    if (controlBusy.current) return;
    controlBusy.current = true;
    setBusy(true);
    try {
      await run();
    } catch {
      showActionFailure(action);
    } finally {
      controlBusy.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const status = classifyLiveProjectionGps({ state: current.state, projection, now });
  const center = useMemo(() => {
    const latest = projection.latestUsable;
    return latest ? ([latest.longitude, latest.latitude] as LngLat) : undefined;
  }, [projection.latestUsable]);
  // Counted seconds, which the ghost advances on: it is raced on the same
  // time and distance the run is credited with. Floored, not rounded, so no
  // second shows before it has passed.
  const elapsedSeconds = Math.max(
    0,
    Math.floor(
      liveDurationSeconds({
        state: current.state,
        durationSeconds: current.durationSeconds,
        samples: liveProjectionSamplesForClock(projection),
        now
      })
    )
  );
  // The stopwatch on screen: real time, stopping only while paused.
  const clockSeconds = Math.max(
    0,
    Math.floor(
      runClockSeconds({ session: current, samples: liveProjectionSamplesForClock(projection), now })
    )
  );
  // Guide, then ghost, then the runner's own trace on top: the line that
  // matters most is the one they are drawing.
  const loop = useMemo(
    () =>
      panels.loopGuide && (status.state === 'strong' || status.state === 'recovered')
        ? liveProjectionLoopFeedback(projection)
        : undefined,
    [panels.loopGuide, projection, status.state]
  );
  // The quest's stops on the live map (display only, as the list above). The
  // suggested path is re-planned from where you are through only the stops
  // still to go, so a passed stop drops out of it and turns into a tick.
  const passedKey = (stops ?? [])
    .filter((stop) => stop.passed)
    .map((stop) => stop.id)
    .join(',');
  const passedStops = useMemo(() => new Set(passedKey ? passedKey.split(',') : []), [passedKey]);
  const questHere = center ?? quest?.mapPosition;
  const questPins = useMemo(
    () =>
      panels.questStops && quest ? liveQuestPins(quest.checkpoints, passedStops, questHere) : [],
    [panels.questStops, passedStops, quest, questHere]
  );
  const questLayers = useMemo(
    () =>
      panels.questStops && quest
        ? questMapLayers(quest, {
            ...(questHere ? { from: questHere } : {}),
            passed: passedStops,
            showStart: false
          })
        : [],
    [panels.questStops, passedStops, quest, questHere]
  );
  // The quest's time limit runs from the run's first point, pauses included,
  // the same way the server checks it.
  // From the first clear point, as the server times a quest (`withinTimeLimit`
  // runs over points accurate to 50 m).
  const questStart = projection.firstQuestEligible;
  const questStartMs = questStart ? Date.parse(questStart.recordedAt) : undefined;
  const [locked, setLocked] = useState(false);
  const [closed, setClosed] = useState(false);
  const context = liveRunContext({
    closed,
    quest: panels.questStops
      ? {
          stops: stops ?? [],
          secondsLeft: questSecondsLeft(quest?.timeLimitMinutes, questStartMs, now)
        }
      : undefined,
    paused: current.state === 'paused',
    recoveredPause: current.pauseReason === 'recovered',
    loop,
    gpsWarning: status.state !== 'strong' && status.state !== 'paused',
    // Large stats hide the map's buttons, so don't point at one.
    freePan: cameraMode !== 'follow' && !largeStats,
    guideName: guide?.name
  });
  const lastKm = useRef(Math.floor(session.distanceMeters / 1000));

  useEffect(() => {
    if (!recording) return;
    const km = Math.floor(current.distanceMeters / 1000);
    if (loop?.ready && !closed) {
      setClosed(true);
      haptic('confirm');
    } else if (km > lastKm.current) haptic('commit');
    lastKm.current = Math.max(lastKm.current, km);
  }, [recording, current.distanceMeters, loop?.ready, closed]);
  const [loopBright, setLoopBright] = useState(true);
  const loopReady = loop?.ready === true;
  useEffect(() => {
    if (!loopReady || reduceMotion) return;
    const timer = setInterval(() => setLoopBright((bright) => !bright), 900);
    return () => clearInterval(timer);
  }, [loopReady, reduceMotion]);
  // Only a ghost moves with the clock; without one the map need not redraw each second.
  const ghostSeconds = ghost ? elapsedSeconds : 0;
  const layers = useMemo(() => {
    const liveRoute = projection.routeLayers;
    return [
      ...questLayers,
      ...routeGuideLayers(guide),
      ...ghostLayers(ghost, ghostSeconds),
      ...liveRoute.map((layer) => ({
        ...layer,
        id: `${layer.id}-glow`,
        kind: 'run-glow' as const
      })),
      ...liveRoute,
      ...(loop && (!closed || loop.ready)
        ? [{ ...loop.layer, opacity: !reduceMotion && loop.ready && !loopBright ? 0.5 : 1 }]
        : []),
      ...(center
        ? [
            {
              id: 'private-runner-location',
              kind: 'runner-location' as const,
              data: {
                type: 'FeatureCollection' as const,
                features: [
                  {
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'Point' as const, coordinates: center }
                  }
                ]
              }
            }
          ]
        : [])
    ];
  }, [
    center,
    ghost,
    ghostSeconds,
    guide,
    loop,
    closed,
    loopBright,
    projection.routeLayers,
    questLayers,
    reduceMotion
  ]);
  const ghostStatus = useMemo(
    () => (ghost ? ghostCard(ghost, elapsedSeconds, current.distanceMeters) : undefined),
    [current.distanceMeters, elapsedSeconds, ghost]
  );

  if (current.state === 'completed-local')
    return (
      <ActivityResults
        session={current}
        {...(ghostStatus ? { ghostResult: ghostStatus.headline } : {})}
        onQueue={async () => {
          await transition('queued');
          const refreshed = await activityRecorder.get(current.id, accountId);
          if (refreshed) {
            const result = await sync.sync(refreshed);
            setCurrent(result.session);
            onChange(result.session);
          }
        }}
        onDiscard={async () => {
          await transition('discarded');
          onExit();
        }}
      />
    );
  if (
    ['queued', 'syncing', 'failed', 'processed'].includes(current.state) ||
    ['rejected', 'derived', 'deleted'].includes(current.remoteStatus ?? '')
  )
    return (
      <ActivityDetail
        session={current}
        sync={sync}
        onExit={onExit}
        {...(onDeleted ? { onDeleted } : {})}
        {...(onOpenMap ? { onOpenMap } : {})}
      />
    );

  return (
    // Cancels the shell's whole padding, so the panel meets the screen's edges.
    <View
      style={[
        styles.liveScreen,
        { marginBottom: -space.lg, marginHorizontal: -space.xl, marginTop: -space.xl }
      ]}
    >
      <View
        style={{ flex: 1 }}
        pointerEvents={locked ? 'none' : 'auto'}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        <MapSurface
          localLayers={layers}
          accessibilityLabel="Map of your run"
          tilt
          // Large stats leave a short map, where the buttons would overlap.
          showControls={!largeStats}
          compactControls
          approachingStart={Boolean(!closed && loop && loop.gap <= 250)}
          {...(center ? { initialCenter: center, liveCenter: center, initialFollow: true } : {})}
          recenterEnabled={Boolean(center)}
          onEnterFreePan={() => setCameraMode('free-pan')}
          onRequestRecenter={() => {
            if (!center) return;
            const request = { id: (recenterRequest?.id ?? 0) + 1, coordinate: center };
            setRecenterRequest(request);
            setCameraMode('follow');
          }}
          {...(recenterRequest ? { recenterRequest } : {})}
        >
          <QuestStopMarkers stops={questPins} passed={passedStops} />
        </MapSurface>
      </View>
      <LiveRunChips state={current.state} gps={status} />
      {recording && !locked && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Lock run controls"
          disabled={busy}
          onPress={() => setLocked(true)}
          style={[
            styles.secondaryButton,
            { position: 'absolute', top: 8, right: 12, minHeight: 44, paddingHorizontal: space.md }
          ]}
        >
          <Text style={styles.secondaryText}>Lock</Text>
        </Pressable>
      )}
      <LiveRunPanel
        state={current.state}
        gps={status}
        now={now}
        distanceMeters={current.distanceMeters}
        clockSeconds={clockSeconds}
        pace={provisionalPace(current)}
        context={context}
        ghost={ghostStatus}
        heartRate={strapLine}
        problems={[refreshError, subscriptionError].filter(
          (problem): problem is string => problem !== undefined
        )}
        locked={locked && recording}
        onUnlock={() => setLocked(false)}
        largeStats={largeStats}
        onLargeStats={setLargeStats}
        busy={busy}
        onPause={() => void control('pause', () => transition('paused'))}
        onResume={() => void control('resume', () => transition('resumed'))}
        onFinish={() => void control('finish', finish)}
      />
    </View>
  );
}

const terminalRemoteStatus = (status: ActivitySession['remoteStatus']): boolean =>
  ['derived', 'rejected', 'deleted'].includes(status ?? '');

const remoteStatusRank = (status: ActivitySession['remoteStatus']): number =>
  status === 'received'
    ? 1
    : status === 'validating'
      ? 2
      : status === 'accepted'
        ? 3
        : status
          ? 4
          : 0;

export const reseedActivityDetailSession = (
  current: ActivitySession,
  parent: ActivitySession
): ActivitySession => {
  if (current.id !== parent.id || current.accountId !== parent.accountId) return parent;
  const remoteId = parent.remoteId ?? current.remoteId;
  const remoteStatus =
    remoteStatusRank(parent.remoteStatus) >= remoteStatusRank(current.remoteStatus)
      ? (parent.remoteStatus ?? current.remoteStatus)
      : current.remoteStatus;
  if (remoteId === current.remoteId && remoteStatus === current.remoteStatus) return current;
  return { ...current, remoteId, remoteStatus };
};

export function ActivityDetail({
  session,
  sync,
  onExit,
  onDeleted,
  onOpenMap
}: {
  session: ActivitySession;
  sync: ReturnType<typeof createActivitySyncCoordinator>;
  onExit: () => void;
  onDeleted?: (session: ActivitySession) => void;
  onOpenMap?: (runId: string) => void;
}) {
  const styles = useAppStyles();
  const [current, setCurrent] = useState(session);
  const [detail, setDetail] = useState<ActivityDetail>();
  const [localSamples, setLocalSamples] = useState<RecordedLocationSample[]>([]);
  const [deleteState, setDeleteState] = useState<'idle' | 'deleting' | 'failed'>('idle');
  const deleteInFlight = useRef(false);
  const mounted = useRef(true);
  const refreshGeneration = useRef(0);
  const sessionKey = `${session.accountId}:${session.id}:${session.remoteId ?? ''}:${session.remoteStatus ?? ''}`;
  const currentKey = `${current.accountId}:${current.id}:${current.remoteId ?? ''}:${current.remoteStatus ?? ''}`;
  const parentRemoteId = session.remoteId;
  const parentRemoteStatus = session.remoteStatus;
  const currentRemoteId = current.remoteId;
  const presentation = useMemo(
    () => activityResultPresentation(detail, current.remoteStatus),
    [current.remoteStatus, detail]
  );
  // A run from a file can't claim (ADR-0020), so it reads as a Free run here.
  const resultMode = resultsHudMode(detail?.runMode ?? hudModeOf(current.runStart), detail?.source);
  const claimRun =
    presentation.state === 'validated' && current.remoteId && canClaim(resultMode)
      ? claimableRunId([{ ...presentation.detail, id: current.remoteId, runMode: resultMode }])
      : undefined;
  const loopFound = Boolean(claimRun && detail?.summary?.loopDetected);
  const sourceLabel = runSourceLabel(detail?.source, detail?.sourceDevice);
  const metricsPanel = useMemo(
    () => runMetricsPanel(presentation, localSamples),
    [presentation, localSamples]
  );
  // Only a counted run is shared, and with the route the server returns, so the
  // image never shows a part of the route the runner chose to hide.
  const shareCard = useMemo(
    () =>
      presentation.state === 'validated' && metricsPanel
        ? runShareCard({
            metrics: metricsPanel.metrics,
            startedAt: current.startedAt,
            lines: linesFromGeometry(presentation.detail.geometry)
          })
        : null,
    [presentation, metricsPanel, current.startedAt]
  );
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => {
    if (current.serverOnly) return;
    let isMounted = true;
    void activityRecorder.liveSamples(current.id, current.accountId).then((samples) => {
      if (isMounted) setLocalSamples(samples);
    });
    return () => {
      isMounted = false;
    };
  }, [current.id, current.accountId, current.serverOnly]);

  useEffect(() => {
    setCurrent((previous) => reseedActivityDetailSession(previous, session));
    setDetail((previous) =>
      currentRemoteId && parentRemoteId && currentRemoteId !== parentRemoteId ? undefined : previous
    );
    // sessionKey captures only monotonic identity/status reconciliation, not parent object churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, currentRemoteId, parentRemoteId, parentRemoteStatus]);

  const updateFromServer = useCallback(
    async (activeSession: ActivitySession) => {
      if (!activeSession.remoteId) return;
      const generation = ++refreshGeneration.current;
      try {
        const next = await sync.refresh(activeSession);
        const refreshed = activeSession.serverOnly
          ? undefined
          : await activityRecorder.get(activeSession.id, activeSession.accountId);
        if (!mounted.current || generation !== refreshGeneration.current) return;
        if (next) setDetail(next);
        if (refreshed) setCurrent((previous) => reseedActivityDetailSession(previous, refreshed));
      } catch {
        // Cached lifecycle metadata never supplies a result detail while offline.
      }
    },
    [sync]
  );
  useEffect(() => {
    mounted.current = true;
    if (currentRemoteId) void updateFromServer(current);
    return () => {
      mounted.current = false;
      refreshGeneration.current += 1;
    };
  }, [currentKey, current, currentRemoteId, updateFromServer]);
  // Processing finishes asynchronously. Check briefly while this result is
  // visible, without repeatedly attempting an upload or polling indefinitely.
  const checking =
    presentation.state === 'pending' &&
    (detail?.status === 'validating' || detail?.status === 'accepted');
  useEffect(() => {
    if (!checking || !current.remoteId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = (delay: number) => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        await updateFromServer(current);
        if (!cancelled && delay < 8000) check(delay * 2);
      }, delay);
    };
    check(1000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [checking, current, updateFromServer]);
  const retry = async () => {
    // Parent reconciliation may have learned a remote ID before its state effect commits.
    const latest = reseedActivityDetailSession(current, session);
    const next = await sync.sync(latest);
    if (!mounted.current) return;
    setCurrent((previous) => reseedActivityDetailSession(previous, next.session));
    if (next.status) void updateFromServer(next.session);
  };
  const remove = async () => {
    if (deleteInFlight.current) return;
    deleteInFlight.current = true;
    setDeleteState('deleting');
    try {
      await sync.delete(current);
    } catch {
      deleteInFlight.current = false;
      if (mounted.current) setDeleteState('failed');
      return;
    }
    onDeleted?.(current);
    if (mounted.current) onExit();
  };
  // m:ss per km, as everywhere else (a phone showed 00:02:45 here).
  const localPace = calculatedPace(current);
  const terminalRejected = presentation.state === 'rejected';
  const terminalDeleted = presentation.state === 'deleted';
  const canSync =
    !current.serverOnly &&
    presentation.state === 'pending' &&
    !terminalRemoteStatus(current.remoteStatus);
  // A pending result is the one moment the app asks for patience, so Rho says
  // what is happening. A rejected or deleted activity is a settled answer and
  // gets no cue.
  const guidanceCandidates = useMemo<readonly LoopGuidanceCue[]>(
    () => (presentation.state === 'pending' ? ['pending-result'] : []),
    [presentation.state]
  );
  const guidance = useLoopGuidance(guidanceCandidates);
  const canRefresh =
    Boolean(current.remoteId) && !['rejected', 'deleted'].includes(current.remoteStatus ?? '');
  const openClaim = onOpenMap && claimRun ? () => onOpenMap(claimRun) : undefined;
  return (
    <View style={styles.recordCard}>
      <Text style={styles.eyebrow}>
        {presentation.state === 'validated'
          ? 'RUN COUNTED'
          : terminalRejected
            ? 'SAVED PRIVATELY'
            : terminalDeleted
              ? 'DELETED ON TURFR'
              : 'RUN CHECK'}
      </Text>
      <ActivityDetailMap presentation={presentation} localSamples={localSamples} />
      <Text style={styles.recordTitle}>
        {loopFound
          ? 'You closed a loop!'
          : presentation.state === 'validated'
            ? 'Your run counts.'
            : terminalRejected
              ? 'Run saved privately.'
              : terminalDeleted
                ? 'Run deleted.'
                : current.state === 'failed'
                  ? 'Not sent yet.'
                  : VERIFYING_RUN_TITLE}
      </Text>
      {sourceLabel ? <Text style={styles.privateNote}>{sourceLabel}</Text> : null}
      {guidance.cue && <LoopCallout cue={guidance.cue} onDismiss={guidance.dismiss} />}
      <Text style={styles.lead}>
        {presentation.state === 'validated'
          ? 'Your totals are in. Your sharing settings still apply.'
          : terminalRejected
            ? rejectedRunLead(presentation.detail?.rejectionReason)
            : terminalDeleted
              ? 'This run was deleted from your account.'
              : current.state === 'failed'
                ? 'Not sent yet. Refresh to try again.'
                : pendingCopy(resultMode)}
      </Text>
      {fallbackNote(current.refusedRunMode) ? (
        <Text style={styles.privateNote}>{fallbackNote(current.refusedRunMode)}</Text>
      ) : null}
      {metricsPanel ? (
        <SummaryMetrics
          distance={metricsPanel.headline.distanceKm}
          time={metricsPanel.headline.elapsedTime}
          timeLabel="Elapsed time"
          pace={metricsPanel.headline.pace}
          provenance={
            presentation.state === 'validated'
              ? 'Verified run totals'
              : "Saved on your phone. We're still checking your run."
          }
        />
      ) : presentation.state === 'validated' ? (
        <SummaryMetrics
          distance={(presentation.detail.summary!.distanceMeters / 1_000).toFixed(2)}
          time={formatDuration(presentation.detail.summary!.durationSeconds)}
          pace={calculatedPace(presentation.detail.summary!)}
          provenance="Verified run totals"
        />
      ) : (
        <SummaryMetrics
          distance={(current.distanceMeters / 1_000).toFixed(2)}
          time={formatDuration(current.durationSeconds)}
          pace={localPace}
          provenance="Recorded on your device. Run check pending."
        />
      )}
      {openClaim && (
        <>
          <PrimaryButton label="Claim Turf" onPress={openClaim} />
          <Text style={styles.privateNote}>Review your loop on the map before you claim it.</Text>
          <Pressable hitSlop={TEXT_TAP_SLOP} accessibilityRole="button" onPress={onExit}>
            <Text style={styles.textButton}>Maybe later</Text>
          </Pressable>
        </>
      )}
      {shareCard ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share your run as an image"
            onPress={() => setShareOpen(true)}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryText}>Share your run</Text>
          </Pressable>
          {shareOpen ? (
            <RunShareSheet card={shareCard} visible onClose={() => setShareOpen(false)} />
          ) : null}
        </>
      ) : null}
      {metricsPanel ? <RunSplits panel={metricsPanel} /> : null}
      {(terminalRejected || terminalDeleted) && (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>
              {terminalDeleted ? 'Deleted on TURFR' : 'Saved privately'}
            </Text>
            <Text style={styles.noticeCopy}>
              {terminalDeleted
                ? 'This run was deleted from your account.'
                : (presentation.detail?.validationErrors?.join(' ') ??
                  "This run doesn't count toward your totals.")}
            </Text>
          </View>
        </View>
      )}
      {presentation.state === 'validated' && (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text style={styles.noticeIcon}>✓</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>Run counted</Text>
            <Text style={styles.noticeCopy}>
              {presentation.detail.summary!.privacyTrimmed
                ? 'Start, finish, and route fragments inside saved privacy zones were removed.'
                : 'None of your route is near your privacy zones, so it is kept whole.'}
            </Text>
          </View>
        </View>
      )}
      {presentation.state === 'validated' && resultMode === 'quest' ? (
        <Text style={styles.privateNote}>{countedNext(resultMode)}</Text>
      ) : null}
      {canSync && (
        <PrimaryButton
          label={current.state === 'failed' ? 'Try again' : 'Send now'}
          onPress={() => void retry()}
        />
      )}
      {canRefresh && (
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          onPress={() => void updateFromServer(current)}
        >
          <Text style={styles.textButton}>
            {current.remoteStatus === 'derived' ? 'Refresh result' : 'Check again'}
          </Text>
        </Pressable>
      )}
      {deleteState === 'failed' && (
        <Text style={styles.destructive} accessibilityLiveRegion="polite">
          Couldn’t delete this run. Try again.
        </Text>
      )}
      <Pressable
        hitSlop={TEXT_TAP_SLOP}
        accessibilityRole="button"
        accessibilityState={{
          disabled: deleteState === 'deleting',
          busy: deleteState === 'deleting'
        }}
        disabled={deleteState === 'deleting'}
        onPress={() => void remove()}
      >
        <Text style={[styles.textButton, styles.destructive]}>
          {deleteState === 'deleting'
            ? 'Deleting…'
            : deleteState === 'failed'
              ? 'Retry delete'
              : 'Delete run'}
        </Text>
      </Pressable>
      <Pressable hitSlop={TEXT_TAP_SLOP} accessibilityRole="button" onPress={onExit}>
        <Text style={styles.textButton}>Done</Text>
      </Pressable>
    </View>
  );
}

function ActivityDetailMap({
  presentation,
  localSamples
}: {
  presentation: ReturnType<typeof activityResultPresentation>;
  localSamples: readonly RecordedLocationSample[];
}) {
  const derivedRoute = useMemo(() => derivedResultRouteLayers(presentation), [presentation]);
  const derivedCenter = useMemo(() => {
    const geometry = derivedRoute.find((layer) => layer.kind === 'line')?.data.features[0]
      ?.geometry;
    return geometry ? derivedRouteCenter(geometry as Geometry) : undefined;
  }, [derivedRoute]);

  const localRoute = useMemo(() => liveRouteLayers(localSamples), [localSamples]);
  const localCenter = useMemo(() => {
    const geometry = localRoute[0]?.data.features[0]?.geometry;
    return geometry ? derivedRouteCenter(geometry as Geometry) : undefined;
  }, [localRoute]);

  const isDerived =
    presentation.state === 'validated' && derivedRoute.length > 0 && Boolean(derivedCenter);
  const activeRoute = isDerived
    ? derivedRoute
    : // A fully trimmed result must never fall back to the phone's raw trace.
      presentation.state === 'pending' && localRoute.length > 0 && localCenter
      ? localRoute
      : [];
  const activeCenter = isDerived ? derivedCenter : localCenter;
  const geometry = activeRoute.find((layer) => layer.kind === 'line')?.data.features[0]?.geometry;
  const bounds = useMemo(() => (geometry ? resultRouteBounds(geometry) : undefined), [geometry]);

  if (!activeRoute.length || !activeCenter) {
    return null;
  }

  return (
    <View style={stylesForResultMap.container}>
      <MapSurface
        localLayers={activeRoute}
        accessibilityLabel={isDerived ? 'Your checked run route.' : 'Your run route.'}
        initialCenter={activeCenter as LngLat}
        {...(bounds ? { fitBounds: { bounds, padding: 32, duration: 0 } } : {})}
        showControls={false}
        recenterEnabled={false}
        showAttribution
      />
    </View>
  );
}

/**
 * The three figures a finished run is read by.
 *
 * `provenance` sits under the row rather than per cell: all three come from
 * the same source at the same moment, and repeating "Provisional" three times
 * made the row harder to read without making it more truthful.
 */
function SummaryMetrics({
  distance,
  time,
  timeLabel = 'Time',
  pace,
  provenance
}: {
  distance: string;
  time: string;
  timeLabel?: string;
  pace: string;
  provenance: string;
}) {
  const styles = useAppStyles();
  return (
    <>
      <View style={styles.metricRow}>
        <View style={styles.metricCell}>
          <Text style={styles.metricCellValue}>{distance}</Text>
          <Text style={styles.metricCellLabel}>Distance km</Text>
        </View>
        <View style={styles.metricCell}>
          <Text style={styles.metricCellValue}>{time}</Text>
          <Text style={styles.metricCellLabel}>{timeLabel}</Text>
        </View>
        <View style={styles.metricCell}>
          <Text style={styles.metricCellValue}>{pace}</Text>
          <Text style={styles.metricCellLabel}>Pace /km</Text>
        </View>
      </View>
      <Text style={styles.provisional}>{provenance}</Text>
    </>
  );
}

/** Climb, best km, best efforts and splits; the phone's until the server's arrive. */
function RunSplits({ panel }: { panel: RunMetricsPanel }) {
  const styles = useAppStyles();
  return (
    <View accessibilityLabel="Splits">
      {panel.stats.length ? (
        <View style={styles.metricRow}>
          {panel.stats.map((stat) => (
            <View key={stat.label} style={styles.metricCell}>
              <Text style={styles.metricCellValue}>{stat.value}</Text>
              <Text style={styles.metricCellLabel}>{stat.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {panel.efforts.length ? (
        <View accessibilityLabel="Best efforts" style={styles.effortBlock}>
          <Text accessibilityRole="header" style={styles.effortTitle}>
            Best efforts
          </Text>
          {panel.efforts.map((effort) => (
            <View
              key={effort.label}
              style={styles.splitRow}
              accessible
              accessibilityLabel={`${effort.label} in ${effort.value}`}
            >
              <Text style={styles.splitLabel}>{effort.label}</Text>
              <Text style={styles.splitValue}>{effort.value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {panel.splits.map((split) => (
        <View
          key={split.label}
          style={styles.splitRow}
          accessible
          accessibilityLabel={[
            split.label,
            `${split.pace} per km`,
            split.climb,
            split.fastest ? 'best km' : null
          ]
            .filter(Boolean)
            .join(', ')}
        >
          <Text style={styles.splitLabel}>
            {split.fastest ? `${split.label} · Best` : split.label}
          </Text>
          <Text style={styles.splitValue}>
            {split.climb ? `${split.pace} /km · ${split.climb}` : `${split.pace} /km`}
          </Text>
        </View>
      ))}
      {panel.note ? (
        <Text style={styles.provisional} accessibilityLiveRegion="polite">
          {panel.note}
        </Text>
      ) : null}
    </View>
  );
}

const stylesForResultMap = {
  container: { height: 300, marginBottom: space.md, overflow: 'hidden' as const }
};

function ActivityResults({
  session,
  ghostResult,
  onQueue,
  onDiscard
}: {
  session: ActivitySession;
  /** Where the race ended against the ghost, as the live card last put it. */
  ghostResult?: string;
  onQueue: () => void;
  onDiscard: () => void;
}) {
  const styles = useAppStyles();
  const mode = hudModeOf(session.runStart);
  const copy = resultCopy(mode);
  const pace = calculatedPace(session);
  /** Discarding can't be undone, so it asks first (tip 9: rare, destructive things wait a step). */
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  return (
    <View style={styles.recordCard}>
      <Text style={styles.eyebrow}>{`${MODE_LABEL[mode]} · LOCAL RESULT`}</Text>
      <Text style={styles.recordTitle}>{copy.title}</Text>
      {ghostResult ? <Text style={styles.lead}>{ghostResult}</Text> : null}
      <Text style={styles.lead}>{copy.lead}</Text>
      {/* Distance, time, and pace as one row of equals, which is how a
          finished run is actually read. */}
      {/* The numbers you just ran are uncovered, not faded in (tip 5). */}
      <MaskReveal>
        <View style={styles.metricRow}>
          <View style={styles.metricCell}>
            <Text style={styles.metricCellValue}>{(session.distanceMeters / 1000).toFixed(2)}</Text>
            <Text style={styles.metricCellLabel}>Distance km</Text>
          </View>
          <View style={styles.metricCell}>
            <Text style={styles.metricCellValue}>{formatDuration(session.durationSeconds)}</Text>
            <Text style={styles.metricCellLabel}>Time</Text>
          </View>
          <View style={styles.metricCell}>
            <Text style={styles.metricCellValue}>{pace}</Text>
            <Text style={styles.metricCellLabel}>Pace /km</Text>
          </View>
        </View>
      </MaskReveal>
      <PrimaryButton label="Save run" onPress={onQueue} />
      <Pressable
        hitSlop={TEXT_TAP_SLOP}
        accessibilityRole="button"
        accessibilityLabel="Discard this run"
        onPress={() => setConfirmingDiscard(true)}
      >
        <Text style={[styles.textButton, styles.discardLink]}>Discard this run</Text>
      </Pressable>
      <BottomSheet
        visible={confirmingDiscard}
        title="Discard this run?"
        onClose={() => setConfirmingDiscard(false)}
        actions={
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keep this run"
              onPress={() => setConfirmingDiscard(false)}
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
            >
              <Text style={styles.secondaryText}>Keep it</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Discard the run for good"
              onPress={() => {
                setConfirmingDiscard(false);
                onDiscard();
              }}
              style={({ pressed }) => [styles.dangerButton, pressed && styles.buttonPressed]}
            >
              <Text style={styles.dangerText}>Discard</Text>
            </Pressable>
          </>
        }
      >
        <Text style={styles.lead}>
          It won’t be saved, and it won’t count toward Turf or your week.
        </Text>
      </BottomSheet>
    </View>
  );
}
const formatDuration = (seconds: number) =>
  `${Math.floor(seconds / 3600)
    .toString()
    .padStart(2, '0')}:${Math.floor((seconds / 60) % 60)
    .toString()
    .padStart(2, '0')}:${Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0')}`;
