import * as Location from 'expo-location';
import { space } from '@runsphere/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { MaskReveal } from '../components/MaskReveal';
import { BottomSheet } from '../components/BottomSheet';
import type { LngLat } from '@maplibre/maplibre-react-native';
import type { Geometry } from 'geojson';
import { BestEfforts, DeleteRunAction, RunSplits, RunStatGrid } from './RunSummary';
import { durationLabel } from './run-log-model';
import { splitRows, linesFromGeometry } from './run-detail-layout-model';
import {
  countingCells,
  drawnRouteLayers,
  finishRouteFraction,
  finishShown,
  isFinishWaiting,
  runFinished
} from './run-finish-model';
import { COUNT_UP_FRAME_MS } from '../components/count-up-model';
import { runShareCard } from './run-share-model';
import { RunShareAction } from './RunShareSheet';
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
  ACQUISITION_HINT,
  acquisitionProgress,
  beginPreparationAcquisition,
  preparationFix,
  preparationInterrupted,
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
  mayStartRecording,
  verificationError,
  type RunVerificationGate
} from '../run-verification';
import { deviceAuthenticator, verificationDeviceStore } from '../run-verification.native';
import { type createActivitySyncCoordinator } from '../activity-sync';
import type { ActivityDetail, MobileApiClient } from '../api-client';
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
import { FloatingButton } from '../components/FloatingButton';
import { GoButton } from '../components/GoButton';
import { NavigationIcon } from '../components/NavigationIcon';
import { GlowBackdrop } from '../components/GlowBackdrop';
import { SHEET_OVERLAP, useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { MapSurface } from '../maps/MapSurface';
import { LiveRunMap } from './LiveRunMap';
import {
  liveRouteLayers,
  runnerLocationLayers,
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
import type { ActivityMetrics, QuestDetail } from '@runsphere/contracts';
import {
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

/**
 * Why a start stopped, in a few words: the Try again button under it is the
 * next step, so the message doesn't repeat it, and nothing is ever saved
 * before the run starts, so it doesn't say that either.
 */
const NO_GPS_SIGNAL = "Couldn't find a clear GPS signal.";

const PHONE_LOCATION_OFF = "Your phone's location is off. Turn it on, then try again.";

const POINT_NOT_SAVED =
  "A GPS point couldn't be saved. Check your phone has free space; your earlier route is safe.";

export function ActivityPreparation({
  accountId,
  start,
  locationAsked = false,
  onFix,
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
  /** The runner just answered the location prompt; only Try again asks again. */
  locationAsked?: boolean;
  /** A preview only. GPS checks never go into the saved route. */
  onFix?: (center: [number, number]) => void;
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
  const [message, setMessage] = useState<string>();
  /** Back from Settings with location on: nothing starts until they tap. */
  const [locationBack, setLocationBack] = useState(false);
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
          if (next === 'precise') {
            setMessage(undefined);
            setLocationBack(true);
          }
        })
        .catch(() => mounted.current && setPermission('failure'));
    });
    return () => appState.remove();
  }, [permission]);

  const cancelAcquiring = () => {
    cleanup();
    activationStarted.current = false;
    if (acquisitionState.current)
      showAcquisition({ ...acquisitionState.current, status: 'cancelled' });
    starting.current = false;
  };
  const activateAfterGate = async () => {
    if (!mounted.current || !starting.current || activationStarted.current) return;
    activationStarted.current = true;
    cleanup();
    const now = new Date().toISOString();
    try {
      const id =
        (await activityRecorder.safety.nextRecordingId(accountId)) ??
        `activity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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
        setAcquisition(undefined);
        setMessage("Your run couldn't start.");
      }
    } finally {
      activationStarted.current = false;
      starting.current = false;
    }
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
        setMessage(NO_GPS_SIGNAL);
      }
    }, ACQUISITION_TIMEOUT_MS);
    try {
      const nextSubscription = await recordingLocationAdapter.subscribe((sample) => {
        if (!mounted.current || generation !== acquisitionGeneration.current) return;
        const current = acquisitionState.current;
        if (!current) return;
        const next = preparationFix(current, sample, Date.now());
        showAcquisition(next);
        if (next.usableFixes > current.usableFixes) onFix?.([sample.longitude, sample.latitude]);
        if (next.status === 'ready') {
          if (preparationInterrupted(AppState.currentState)) {
            cancelAcquiring();
            setMessage('The app was in the background.');
            return;
          }
          // Activation closes the watcher and invalidates late callbacks synchronously.
          void activateAfterGate();
        }
        if (next.status === 'timed-out') {
          cleanup();
          starting.current = false;
          setMessage(NO_GPS_SIGNAL);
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
      // Still "acquiring" would leave Cancel as the only button.
      acquisitionState.current = undefined;
      setAcquisition(undefined);
      // Android offers to turn it on by itself; this is for a "No thanks".
      const phoneLocationOn = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!mounted.current || generation + 1 !== acquisitionGeneration.current) return;
      setMessage(phoneLocationOn ? "Couldn't read your location." : PHONE_LOCATION_OFF);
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
  const begin = async (mayAsk: boolean) => {
    if (starting.current) return;
    starting.current = true;
    setMessage(undefined);
    setLocationBack(false);
    const verified = await runVerification();
    if (!mounted.current) return;
    if (!mayStartRecording(verified)) {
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
        currentState === 'precise' || !mayAsk
          ? current
          : await Location.requestForegroundPermissionsAsync();
      const next = getRecordingLocationPermissionState(response);
      if (!mounted.current) return;
      setPermission(next);
      if (next !== 'precise') {
        starting.current = false;
        setMessage(
          next === 'approximate'
            ? 'TURFR needs precise location to map your run.'
            : 'TURFR needs your location to map your run.'
        );
        return;
      }
      await beginAcquisition();
    } catch {
      starting.current = false;
      if (mounted.current) {
        setPermission('failure');
        setMessage("Couldn't check location access.");
      }
    }
  };
  // The tap that opened this route is the start request. A re-render,
  // permission change or dismissed device prompt must never retry it.
  useEffect(() => {
    void begin(!locationAsked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const retry = () => {
    cleanup();
    acquisitionState.current = undefined;
    activationStarted.current = false;
    starting.current = false;
    setAcquisition(undefined);
    // A retry re-verifies. The person is being asked to start a run again, and
    // a verification is evidence about one start, not a pass for the session.
    setGate(idleVerificationGate);
    verification.current = undefined;
    void begin(true);
  };
  const isAcquiring = acquisition?.status === 'acquiring';
  const isActivating = acquisition?.status === 'ready';
  const needsSettings = permission === 'blocked' || permission === 'approximate';
  const verifying = isVerificationBusy(gate);
  const mode = hudModeOf(start);
  const copy = prepareCopy(mode, {
    ...(questTitle ? { questTitle } : {}),
    ...(rivalName ? { rivalName } : {})
  });
  const title =
    message || gate.status === 'failed' || gate.status === 'cancelled'
      ? 'Run not started'
      : locationBack
        ? 'Location is on'
        : isAcquiring
          ? 'Finding a clear GPS signal'
          : permission === 'requesting'
            ? 'Checking location access'
            : 'Starting your run';
  const detail = message ?? gate.message ?? (isAcquiring ? ACQUISITION_HINT : undefined);
  const progress = isAcquiring && !message ? acquisitionProgress(acquisition) : undefined;
  return (
    <View style={styles.runDetailActions}>
      {mode !== 'turf' && <Text style={styles.eyebrow}>{copy.title}</Text>}
      <View accessibilityLiveRegion="polite" style={styles.runDetailActions}>
        <Text accessibilityRole="header" style={styles.runSectionTitle}>
          {title}
        </Text>
        {progress ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={progress.label}
            accessibilityValue={{ min: 0, max: 100, now: progress.percent }}
            style={styles.progressTrack}
          >
            <View style={[styles.progressFill, { width: `${progress.percent}%` }]} />
          </View>
        ) : null}
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {guide && livePanels(mode).routeGuide && (
        <Text style={styles.rowDetail}>
          {`Route guide: ${guide.name}, ${(guide.distanceMetres / 1_000).toFixed(1)} km. ${ROUTE_GUIDE_CAPTION}`}
        </Text>
      )}
      {needsSettings ? (
        <PrimaryButton label="Open location settings" onPress={() => void Linking.openSettings()} />
      ) : (
        gate.status !== 'idle' &&
        !verifying &&
        permission !== 'requesting' &&
        !isAcquiring &&
        !isActivating && (
          <PrimaryButton label={locationBack ? 'Start run' : 'Try again'} onPress={retry} />
        )
      )}
      {!isActivating && (
        <Pressable
          style={styles.secondaryButton}
          accessibilityRole="button"
          onPress={() => {
            if (activationStarted.current) return;
            cancelAcquiring();
            onExit();
          }}
        >
          <Text style={styles.secondaryText}>
            {originLabel && originLabel !== 'Run' ? `Back to ${originLabel}` : 'Cancel'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** Chips, one row of map buttons, the sheet's overlap and air between them. */
const LIVE_CONTROLS_MIN_HEIGHT = 190;

export function ActivityRecording({
  api,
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
  api?: Pick<MobileApiClient, 'getTerritoryClaims'>;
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
  safetyShares?: Pick<
    SafetyShareSender,
    'refresh' | 'observer' | 'tick' | 'status' | 'pause' | 'end'
  >;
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
  // The panel opens on the big figures; its handle gives the map the room.
  const [largeStats, setLargeStats] = useState(true);
  // A small phone with a warning and a quest list leaves a sliver of map, where
  // its buttons would sit on the chips at the top.
  const [roomForControls, setRoomForControls] = useState(true);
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
  useEffect(() => {
    let subscription: Location.LocationSubscription | undefined;
    let cancelled = false;
    if (recording) {
      // Which shares are running is read when recording starts or resumes, so a
      // share started on Safety before the run is picked up.
      void safetyShares?.refresh(current.id, accountId);
      const observeSafety = safetyShares?.observer();
      void runRecordingLocationAdapter
        .subscribe(async (sample) => {
          try {
            if (!cancelled) observeSafety?.(sample);
            await activityRecorder.appendSample(current.id, accountId, sample);
            if (!cancelled) await refresh();
          } catch {
            // A full or locked database must say so, not drop points in silence.
            if (!cancelled && mounted.current) setSubscriptionError(POINT_NOT_SAVED);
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
      if (recording) safetyShares?.pause(current.id, accountId);
      subscription?.remove();
    };
  }, [accountId, current.id, recording, refresh, safetyShares, showRefreshFailure]);
  useEffect(() => {
    if (!recording) return;
    // The clock ticks every second; the heartbeat and reread stay at five.
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    const interval = setInterval(() => {
      safetyShares?.tick(current.id, accountId);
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
  }, [accountId, current.id, recording, refresh, safetyShares, showRefreshFailure]);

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
      const moved = await activityRecorder.transition(
        current.id,
        accountId,
        from,
        to,
        new Date().toISOString(),
        to === 'paused' ? 'manual' : undefined
      );
      if (moved && to === 'paused') safetyShares?.pause(current.id, accountId);
      if (moved && to === 'discarded') safetyShares?.end(current.id, accountId);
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
      if (canTransition(from, 'finishing')) {
        if (!(await activityRecorder.transition(current.id, accountId, from, 'finishing', at))) {
          showActionFailure('finish');
          return;
        }
      }
      // SQLite queued the stop atomically with finishing. Invalidate the GPS
      // observer now, even if saving the result below has to be retried.
      safetyShares?.end(current.id, accountId);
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
    // Don't point at a button that isn't there.
    freePan: cameraMode !== 'follow' && roomForControls,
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
        ? [{ ...loop.layer, pulse: loop.ready && !reduceMotion }]
        : []),
      ...runnerLocationLayers(center)
    ];
  }, [
    center,
    ghost,
    ghostSeconds,
    guide,
    loop,
    closed,
    projection.routeLayers,
    questLayers,
    reduceMotion
  ]);
  const ghostStatus = useMemo(
    () => (ghost ? ghostCard(ghost, elapsedSeconds, current.distanceMeters) : undefined),
    [current.distanceMeters, elapsedSeconds, ghost]
  );

  // Stable, so the clock's tick redraws the panel and not the map (`LiveRunMap`).
  const enterFreePan = useCallback(() => setCameraMode('free-pan'), []);
  const requestRecenter = useCallback(() => {
    if (!center) return;
    setRecenterRequest((previous) => ({ id: (previous?.id ?? 0) + 1, coordinate: center }));
    setCameraMode('follow');
  }, [center]);
  const questMarkers = useMemo(
    () => <QuestStopMarkers stops={questPins} passed={passedStops} />,
    [passedStops, questPins]
  );

  if (current.state === 'completed-local')
    return (
      <ActivityResults
        session={current}
        {...(ghostStatus ? { ghostResult: ghostStatus.headline } : {})}
        onQueue={async () => {
          await transition('queued');
          runFinished(current.id);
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
        onLayout={({ nativeEvent }) =>
          setRoomForControls(nativeEvent.layout.height >= LIVE_CONTROLS_MIN_HEIGHT)
        }
        pointerEvents={locked ? 'none' : 'auto'}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        <LiveRunMap
          key={`${accountId}:${current.id}`}
          identity={`${accountId}:${current.id}`}
          turfApi={mode === 'turf' && (recording || current.state === 'paused') ? api : undefined}
          localLayers={layers}
          accessibilityLabel="Map of your run"
          tilt
          showControls={!locked && roomForControls}
          coveredBottom={SHEET_OVERLAP}
          compactControls
          approachingStart={Boolean(!closed && loop && loop.gap <= 250)}
          {...(center ? { initialCenter: center, liveCenter: center, initialFollow: true } : {})}
          recenterEnabled={Boolean(center)}
          onEnterFreePan={enterFreePan}
          onRequestRecenter={requestRecenter}
          {...(recenterRequest ? { recenterRequest } : {})}
        >
          {questMarkers}
        </LiveRunMap>
      </View>
      <LiveRunChips state={current.state} gps={status} />
      <LiveRunPanel
        state={current.state}
        gps={status}
        safety={safetyShares?.status(current.id, accountId)}
        now={now}
        distanceMeters={current.distanceMeters}
        clockSeconds={clockSeconds}
        pace={provisionalPace(current)}
        context={context}
        ghost={ghostStatus}
        problems={[refreshError, subscriptionError].filter(
          (problem): problem is string => problem !== undefined
        )}
        locked={locked && recording}
        onLock={() => setLocked(true)}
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
  const [mapShown, setMapShown] = useState(false);
  const [savedMetrics, setSavedMetrics] = useState<ActivityMetrics>();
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
    () => runMetricsPanel(presentation, localSamples, savedMetrics),
    [presentation, localSamples, savedMetrics]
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

  useEffect(() => {
    setLocalSamples([]);
    setSavedMetrics(undefined);
    if (current.serverOnly) return;
    let isMounted = true;
    void activityRecorder
      .liveSamples(current.id, current.accountId)
      .then(async (samples) => {
        if (!isMounted) return;
        if (samples.length) return setLocalSamples(samples);
        const metrics = await activityRecorder.deviceMetrics(current.id, current.accountId);
        if (isMounted) setSavedMetrics(metrics);
      })
      .catch(() => {
        // The fetched summary can still render without a phone preview.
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
    () =>
      presentation.state === 'pending' && current.state !== 'failed' ? ['pending-result'] : [],
    [presentation.state, current.state]
  );
  const guidance = useLoopGuidance(guidanceCandidates);
  // Only once the server has counted the run, so nothing celebrated can still
  // change. Remembered here, because showing it takes the run off the list.
  const counted = presentation.state === 'validated';
  const celebrating = useMemo(() => counted && isFinishWaiting(current.id), [counted, current.id]);
  useEffect(() => {
    if (!celebrating) return;
    finishShown(current.id);
    haptic('confirm');
  }, [celebrating, current.id]);
  const canRefresh = Boolean(current.remoteId) && !terminalRejected && !terminalDeleted;
  const openClaim = onOpenMap && claimRun ? () => onOpenMap(claimRun) : undefined;
  const summary = presentation.state === 'validated' ? presentation.detail.summary! : current;
  const headline = metricsPanel?.headline;
  const distanceKm = headline?.distanceKm ?? (summary.distanceMeters / 1000).toFixed(2);
  const elapsedSeconds = metricsPanel?.metrics.elapsedSeconds ?? summary.durationSeconds;
  const cells = resultCells(
    distanceKm,
    durationLabel(elapsedSeconds),
    headline?.pace ?? calculatedPace(summary),
    metricsPanel?.stats
  );
  const title = loopFound
    ? 'You closed a loop!'
    : presentation.state === 'validated'
      ? 'Run saved'
      : terminalRejected
        ? 'Run saved privately.'
        : terminalDeleted
          ? 'Run deleted.'
          : current.state === 'failed'
            ? 'Not sent yet.'
            : VERIFYING_RUN_TITLE;
  const lead =
    presentation.state === 'validated'
      ? presentation.detail.summary!.privacyTrimmed
        ? 'Parts of your route are hidden for privacy.'
        : undefined
      : terminalRejected
        ? rejectedRunLead(presentation.detail?.rejectionReason)
        : terminalDeleted
          ? undefined
          : current.state === 'failed'
            ? 'Your run is saved on this phone. Try sending it again.'
            : pendingCopy(resultMode);
  const fallback = fallbackNote(current.refusedRunMode);
  return (
    <View style={styles.resultPage}>
      <ActivityDetailMap
        presentation={presentation}
        draw={celebrating}
        localSamples={localSamples}
        onClose={onExit}
        onShown={setMapShown}
      />
      <View style={[styles.runDetailActions, mapShown && styles.resultSheet]}>
        {mapShown && <GlowBackdrop />}
        <View style={styles.resultHeader}>
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={styles.resultTitle}
          >
            {title}
          </Text>
          {openClaim ? null : (
            <Pressable accessibilityRole="button" onPress={onExit} style={styles.resultAction}>
              <Text style={styles.resultActionText}>Done</Text>
            </Pressable>
          )}
        </View>
        {sourceLabel && <Text style={styles.eyebrow}>{sourceLabel}</Text>}
        {lead && <Text style={styles.resultCopy}>{lead}</Text>}
        {fallback && <Text style={styles.resultCopy}>{fallback}</Text>}
        {terminalRejected && presentation.detail?.validationErrors?.length ? (
          <Text style={styles.resultCopy}>{presentation.detail.validationErrors.join(' ')}</Text>
        ) : null}
        {presentation.state === 'validated' && resultMode === 'quest' ? (
          <Text style={styles.resultCopy}>{countedNext(resultMode)}</Text>
        ) : null}
        {guidance.cue && <LoopCallout cue={guidance.cue} onDismiss={guidance.dismiss} />}
      </View>
      <RunStatGrid
        cells={celebrating ? countingCells(cells, distanceKm, elapsedSeconds) : cells}
        note={
          metricsPanel?.note ??
          (presentation.state === 'pending' && !current.serverOnly ? 'Saved on your phone' : null)
        }
      />
      {openClaim && (
        <View style={styles.runDetailActions}>
          <Text style={styles.resultCopy}>Review your loop on the map before you claim it.</Text>
          <GoButton label="Claim this turf" icon="flag" onPress={openClaim} />
          <Pressable accessibilityRole="button" onPress={onExit} style={styles.resultAction}>
            <Text style={styles.resultActionText}>Maybe later</Text>
          </Pressable>
        </View>
      )}
      {canSync && (
        <PrimaryButton
          label={current.state === 'failed' ? 'Try again' : 'Send now'}
          onPress={() => void retry()}
        />
      )}
      {shareCard && <RunShareAction card={shareCard} secondary={Boolean(openClaim)} />}
      {metricsPanel && (
        <>
          <RunSplits rows={splitRows(metricsPanel.metrics)} />
          <BestEfforts rows={metricsPanel.efforts} />
        </>
      )}
      {canRefresh && (
        <Pressable
          accessibilityRole="button"
          style={styles.resultAction}
          onPress={() => void updateFromServer(current)}
        >
          <Text style={styles.resultActionText}>
            {current.remoteStatus === 'derived' ? 'Refresh result' : 'Check again'}
          </Text>
        </Pressable>
      )}
      <DeleteRunAction
        busy={deleteState === 'deleting'}
        error={deleteState === 'failed' ? 'Couldn’t delete this run. Try again.' : ''}
        onDelete={() => void remove()}
      />
    </View>
  );
}

function ActivityDetailMap({
  presentation,
  localSamples,
  draw,
  onClose,
  onShown
}: {
  presentation: ReturnType<typeof activityResultPresentation>;
  localSamples: readonly RecordedLocationSample[];
  /** The route draws itself once, when the run has just counted. */
  draw: boolean;
  onClose: () => void;
  /** Whether there is a route to draw; the page under it is a sheet only then. */
  onShown: (shown: boolean) => void;
}) {
  const styles = useAppStyles();
  const { tokens, reduceMotion } = useAppTheme();
  const [ready, setReady] = useState(false);
  const styleReady = useCallback(() => setReady(true), []);
  const [fraction, setFraction] = useState(0);
  const drawing = draw && !reduceMotion && fraction < 1;
  useEffect(() => {
    if (!drawing || !ready) return;
    const started = Date.now();
    const timer = setInterval(
      () => setFraction(finishRouteFraction(Date.now() - started)),
      COUNT_UP_FRAME_MS
    );
    return () => clearInterval(timer);
  }, [drawing, ready]);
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
  const activeRoute = useMemo(
    () =>
      isDerived
        ? derivedRoute
        : // A fully trimmed result must never fall back to the phone's raw trace.
          presentation.state === 'pending' && localRoute.length > 0 && localCenter
          ? localRoute
          : [],
    [derivedRoute, isDerived, localCenter, localRoute, presentation.state]
  );
  const activeCenter = isDerived ? derivedCenter : localCenter;
  const geometry = activeRoute.find((layer) => layer.kind === 'line')?.data.features[0]?.geometry;
  const bounds = useMemo(() => (geometry ? resultRouteBounds(geometry) : undefined), [geometry]);
  const shownRoute = useMemo(
    () => (drawing ? drawnRouteLayers(activeRoute, fraction) : activeRoute),
    [activeRoute, drawing, fraction]
  );

  const shown = activeRoute.length > 0 && Boolean(activeCenter);
  useEffect(() => onShown(shown), [onShown, shown]);
  if (!shown || !activeCenter) return null;

  return (
    <View style={styles.resultMap}>
      <MapSurface
        localLayers={shownRoute}
        onStyleReady={styleReady}
        accessibilityLabel={isDerived ? 'Your checked run route.' : 'Your run route.'}
        initialCenter={activeCenter as LngLat}
        {...(bounds ? { fitBounds: { bounds, padding: 48, duration: 0 } } : {})}
        showControls={false}
        recenterEnabled={false}
        coveredBottom={SHEET_OVERLAP}
        showAttribution
      />
      <FloatingButton label="Close results" onPress={onClose} style={styles.resultClose}>
        <NavigationIcon name="close" color={tokens.text.primary} />
      </FloatingButton>
    </View>
  );
}

const resultCells = (
  distance: string,
  time: string,
  pace: string,
  extra: RunMetricsPanel['stats'] = []
) => [
  { label: 'Distance', value: `${distance} km` },
  { label: 'Elapsed time', value: time },
  { label: 'Pace', value: pace === '—' ? pace : `${pace} /km` },
  ...extra
];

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
    <View style={styles.resultPage}>
      <View style={styles.runDetailActions}>
        <Text accessibilityRole="header" style={styles.recordTitle}>
          {copy.title}
        </Text>
        {ghostResult ? <Text style={styles.resultCopy}>{ghostResult}</Text> : null}
        <Text style={styles.resultCopy}>{copy.lead}</Text>
      </View>
      <MaskReveal>
        <RunStatGrid
          cells={resultCells(
            (session.distanceMeters / 1000).toFixed(2),
            durationLabel(session.durationSeconds),
            pace
          )}
        />
      </MaskReveal>
      <PrimaryButton label="Save run" onPress={onQueue} />
      <Pressable
        style={styles.resultAction}
        accessibilityRole="button"
        accessibilityLabel="Discard this run"
        onPress={() => setConfirmingDiscard(true)}
      >
        <Text style={styles.discardLink}>Discard this run</Text>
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
