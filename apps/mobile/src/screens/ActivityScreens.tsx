import * as Location from 'expo-location';
import { space } from '@runsphere/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, PanResponder, Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import { MaskReveal } from '../components/MaskReveal';
import { BottomSheet } from '../components/BottomSheet';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton';
import type { LngLat } from '@maplibre/maplibre-react-native';
import type { Geometry } from 'geojson';
import { linesFromGeometry } from './run-detail-layout-model';
import { runShareCard } from './run-share-model';
import { RunShareSheet } from './RunShareSheet';
import { activityRecorder } from '../activity-recorder.native';
import {
  canTransition,
  type ActivitySession,
  type RecordingState
} from '../activity-recorder-core';
import {
  isSyntheticLocationEnabled,
  recordingLocationAdapter,
  runRecordingLocationAdapter
} from '../location-adapter';
import {
  ACQUISITION_TIMEOUT_MS,
  cancelAcquisition,
  type AcquisitionState
} from '../activity-acquisition';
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
import type { ActivityDetail, ActivityStatus } from '../api-client';
import { RunCardSkeleton } from './RunLogSection';
import {
  activityHistoryLabel,
  activityHistoryMetric,
  activityResultPresentation,
  rejectedRunLead,
  calculatedPace,
  derivedResultRouteLayers,
  derivedRouteCenter,
  VERIFYING_RUN_TITLE
} from './activity-results-model';
import {
  ADD_RUN_FROM_FILE,
  RUN_FILE_NOTE,
  resultsHudMode,
  runSourceLabel,
  type RunFileOutcome
} from './run-import-model';
import { LoopCallout } from '../components/LoopCallout';
import { PrimaryButton } from '../components/primitives';
import { useLoopGuidance } from '../components/useLoopGuidance';
import type { LoopGuidanceCue } from '../loop-guidance';
import { rhoCue } from '../rho-coach';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { MapSurface } from '../maps/MapSurface';
import {
  GPS_LABEL,
  classifyLiveGps,
  formatLastClear,
  formatProvisionalDistance,
  formatProvisionalDuration,
  latestUsableSample,
  liveRouteLayers,
  liveDurationSeconds,
  liveLoopFeedback,
  liveTraceRead,
  runClockSeconds,
  panelOpenAfterSwipe,
  provisionalPace,
  withNewSamples
} from './live-activity-model';
import { ROUTE_GUIDE_CAPTION, routeGuideLayers, type RouteGuide } from './route-preview-model';
import { ghostCard, ghostLayers, type GhostRun } from './ghost-race-model';
import type { RecordedLocationSample } from '../activity-recorder-core';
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
import { questStopRows, questStopsLine } from './quest-stops-model';
import { liveQuestPins, questMapLayers, questSecondsLeft, questTimeLine } from './quest-map-model';
import { QuestStopMarkers } from './QuestStopMarkers';
import { runMetricsPanel, type RunMetricsPanel } from './run-metrics-preview-model';
import { TEXT_TAP_SLOP } from '../components/touch';
import { WEARABLES_ENABLED } from '../launch-features';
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
    if (acquisitionState.current) showAcquisition(cancelAcquisition(acquisitionState.current));
    starting.current = false;
  };
  const activateAfterGate = async () => {
    if (!starting.current || activationStarted.current) return;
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
        setMessage("Your run couldn't start. Nothing was saved. Try again.");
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
        if (next.status === 'ready' && current.status === 'acquiring') void activateAfterGate();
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
  // No cue here any more. The one that lived on this card was the hike safety
  // prompt, and hiking left the product on 2026-09-06 (`product.md`). Kept as
  // an explicit empty list rather than dropping the hook, because this card is
  // where a pre-recording cue belongs if one is ever approved — mid-record
  // guidance would compete with the GPS notices for the same attention.
  const guidanceCandidates = useMemo<readonly LoopGuidanceCue[]>(() => [], []);
  const guidance = useLoopGuidance(guidanceCandidates);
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
      {/* One cue per screen (docs/voice.md): Rho's warm-up line only when no
          guidance cue is showing. */}
      {guidance.cue ? (
        <LoopCallout cue={guidance.cue} onDismiss={guidance.dismiss} />
      ) : (
        <Text
          style={styles.privateNote}
        >{`Rho: ${rhoCue({ moment: 'pre-run', holdsGround: false })?.message ?? ''}`}</Text>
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
        <PrimaryButton
          // Stable, because the visible label changes three times while this
          // one control works and a screen reader must not hear a rename.
          accessibilityLabel="Start run"
          label={
            verifying
              ? 'Confirming it is you…'
              : permission === 'requesting'
                ? 'Checking location…'
                : isAcquiring
                  ? 'Finding GPS…'
                  : 'Start GPS Run'
          }
          disabled={verifying || permission === 'requesting' || isAcquiring || isActivating}
          onPress={() => void begin()}
        />
      )}
      {(gate.status === 'failed' ||
        gate.status === 'cancelled' ||
        permission === 'denied' ||
        permission === 'failure' ||
        acquisition?.status === 'timed-out') && (
        <Pressable hitSlop={TEXT_TAP_SLOP} accessibilityRole="button" onPress={retry}>
          <Text style={styles.textButton}>
            {gate.status === 'failed' || gate.status === 'cancelled'
              ? 'Try verifying again'
              : 'Retry location'}
          </Text>
        </Pressable>
      )}
      {isAcquiring && (
        <Pressable hitSlop={TEXT_TAP_SLOP} accessibilityRole="button" onPress={cancelAcquiring}>
          <Text style={styles.textButton}>Cancel GPS check</Text>
        </Pressable>
      )}
      <Pressable
        hitSlop={TEXT_TAP_SLOP}
        accessibilityRole="button"
        onPress={() => {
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
  sync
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
}) {
  const styles = useAppStyles();
  // The ghost card takes a status colour that changes as the race does, so the
  // token has to be read here rather than baked into a stylesheet entry.
  const { tokens, reduceMotion } = useAppTheme();
  const [current, setCurrent] = useState(session);
  const [samples, setSamples] = useState<readonly RecordedLocationSample[]>([]);
  // The route as last read, for whom, and when it was last read whole.
  const trace = useRef<{ id: string; samples: readonly RecordedLocationSample[]; fullAt?: number }>(
    {
      id: session.id,
      samples: []
    }
  );
  const [now, setNow] = useState(() => Date.now());
  const [cameraMode, setCameraMode] = useState<'follow' | 'free-pan'>('follow');
  const [recenterRequest, setRecenterRequest] = useState<{ id: number; coordinate: LngLat }>();
  const [subscriptionError, setSubscriptionError] = useState<string>();
  // The panel under the map: open by default, dragged down to see the whole map.
  const [panelOpen, setPanelOpen] = useState(true);
  const panelDrag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_event, gesture) =>
          setPanelOpen((open) => panelOpenAfterSwipe(open, gesture.dy))
      }),
    []
  );
  const mounted = useRef(true);
  const refreshGeneration = useRef(0);
  const sessionRef = useRef({ id: session.id, accountId });
  sessionRef.current = { id: current.id, accountId };
  // Each mode shows only its own panels (M9 9.7). A guide or ghost handed in
  // for a run of another mode is ignored rather than drawn.
  const mode = hudModeOf(current.runStart);
  const panels = livePanels(mode);
  const guide = panels.routeGuide ? offeredGuide : undefined;
  const ghost = panels.ghost ? offeredGhost : undefined;

  /**
   * Rereads the run and its route. Only the points saved since the last read
   * on each fix and heartbeat; the whole route when asked (a state change, a
   * tap), for another run, or once a minute (`liveTraceRead`).
   */
  const refresh = useCallback(
    async ({ full = false }: { full?: boolean } = {}): Promise<ActivitySession | undefined> => {
      if (session.serverOnly) return undefined;
      const generation = ++refreshGeneration.current;
      const identity = sessionRef.current;
      const known =
        trace.current.id === identity.id ? trace.current : { id: identity.id, samples: [] };
      const startedAt = Date.now();
      const read = liveTraceRead({
        trace: known.samples,
        lastFullReadAt: known.fullAt,
        now: startedAt,
        full
      });
      const [fresh, rows] = await Promise.all([
        activityRecorder.get(identity.id, identity.accountId),
        read.kind === 'full'
          ? activityRecorder.liveSamples(identity.id, identity.accountId)
          : activityRecorder.liveSamplesAfter(identity.id, identity.accountId, read.after)
      ]);
      if (
        !mounted.current ||
        generation !== refreshGeneration.current ||
        identity.id !== sessionRef.current.id
      )
        return fresh;
      if (fresh) setCurrent(fresh);
      const next =
        read.kind === 'full'
          ? { id: identity.id, samples: rows, fullAt: startedAt }
          : { ...trace.current, samples: withNewSamples(trace.current.samples, rows) };
      if (next.samples !== trace.current.samples) setSamples(next.samples);
      trace.current = next;
      return fresh;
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
  // Keyed on recording or not, never on the exact state: the first point after
  // a resume turns 'resumed' into 'active', and restarting the location
  // stream then could drop the points that follow.
  const recording = current.state === 'active' || current.state === 'resumed';
  useEffect(() => {
    void refresh({ full: true });
  }, [current.state, refresh]);
  // A strap stays connected through a pause; each point takes its latest reading.
  const strap = useStrapDuringRun({
    enabled: WEARABLES_ENABLED && !session.serverOnly,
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
      void runRecordingLocationAdapter
        .subscribe(async (sample) => {
          await activityRecorder.appendSample(current.id, accountId, {
            ...sample,
            heartRateBpm: bpmAt(Date.parse(sample.recordedAt)) ?? null
          });
          if (!cancelled) await refresh();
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
  }, [accountId, bpmAt, current.id, recording, refresh]);
  useEffect(() => {
    if (!recording) return;
    // The clock ticks every second; the heartbeat and reread stay at five.
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    const interval = setInterval(() => {
      void activityRecorder
        .heartbeat(current.id, accountId, new Date().toISOString())
        .then(() => void refresh());
    }, 5_000);
    return () => {
      clearInterval(clock);
      clearInterval(interval);
    };
  }, [accountId, current.id, recording, refresh]);

  // The saved state, not the one on screen: a point can turn 'resumed' into
  // 'active' after the last reread, and a transition from the wrong state is
  // silently not applied, so Pause or Finish would do nothing.
  const savedState = async (): Promise<RecordingState> =>
    (await activityRecorder.get(current.id, accountId))?.state ?? current.state;
  const transition = async (to: RecordingState) => {
    const from = await savedState();
    // A second tap, after the first already moved the run on.
    if (!canTransition(from, to)) {
      const fresh = await refresh({ full: true });
      if (fresh) onChange(fresh);
      return;
    }
    await activityRecorder.transition(
      current.id,
      accountId,
      from,
      to,
      new Date().toISOString(),
      to === 'paused' ? 'manual' : undefined
    );
    const fresh = await refresh({ full: true });
    if (fresh) onChange(fresh);
  };
  const finish = async () => {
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
    const fresh = await refresh({ full: true });
    if (fresh) onChange(fresh);
  };
  const status = classifyLiveGps({ state: current.state, samples, now });
  const center = useMemo(() => {
    const latest = latestUsableSample(samples);
    return latest ? ([latest.longitude, latest.latitude] as LngLat) : undefined;
  }, [samples]);
  // Counted seconds, which the ghost advances on: it is raced on the same
  // time and distance the run is credited with. Floored, not rounded, so no
  // second shows before it has passed.
  const elapsedSeconds = Math.max(
    0,
    Math.floor(
      liveDurationSeconds({
        state: current.state,
        durationSeconds: current.durationSeconds,
        samples,
        now
      })
    )
  );
  // The stopwatch on screen: real time, stopping only while paused.
  const clockSeconds = Math.max(0, Math.floor(runClockSeconds({ session: current, samples, now })));
  // Guide, then ghost, then the runner's own trace on top: the line that
  // matters most is the one they are drawing.
  const loop = useMemo(
    () =>
      panels.loopGuide && (status.state === 'strong' || status.state === 'recovered')
        ? liveLoopFeedback(samples)
        : undefined,
    [panels.loopGuide, samples, status.state]
  );
  const stops = useMemo(
    () => (panels.questStops && quest ? questStopRows(quest.checkpoints, samples) : undefined),
    [panels.questStops, quest, samples]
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
  const questStart = samples.find((sample) => sample.disposition !== 'weak-accuracy');
  const questStartMs = questStart ? Date.parse(questStart.recordedAt) : undefined;
  const questTime = panels.questStops
    ? questTimeLine(
        questSecondsLeft(quest?.timeLimitMinutes, questStartMs, now),
        Boolean(stops?.length) && stops!.every((stop) => stop.passed)
      )
    : null;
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
    const liveRoute = liveRouteLayers(samples);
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
      ...(loop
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
  }, [center, ghost, ghostSeconds, guide, loop, loopBright, questLayers, reduceMotion, samples]);
  const ghostStatus = useMemo(
    () => (ghost ? ghostCard(ghost, elapsedSeconds, current.distanceMeters) : undefined),
    [current.distanceMeters, elapsedSeconds, ghost]
  );
  const recoveredPause = current.state === 'paused' && current.pauseReason === 'recovered';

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
    <View style={styles.liveScreen}>
      <MapSurface
        localLayers={layers}
        accessibilityLabel="Map of your run"
        tilt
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
      {/* The run's own title bar, so the screen says what it is without the
          tab bar that is deliberately hidden while recording. */}
      <View style={styles.liveTitleBar} pointerEvents="none">
        <Text accessibilityRole="header" style={styles.liveTitle}>
          Live run
        </Text>
        <View
          accessible
          accessibilityLabel={`${GPS_LABEL[status.state]}. ${status.message}`}
          style={styles.liveGpsRow}
        >
          <View
            style={[
              styles.liveGpsDot,
              { backgroundColor: tokens.status[status.state === 'strong' ? 'success' : 'warning'] }
            ]}
          />
          <Text style={styles.liveGpsText}>{GPS_LABEL[status.state]}</Text>
        </View>
      </View>
      <View style={styles.liveOverlay}>
        {/* Drag down to hide the panel and see the whole map; drag up or tap
            to bring it back. Distance, time and pace stay in view either way. */}
        <Pressable
          {...panelDrag.panHandlers}
          accessibilityRole="button"
          accessibilityLabel={panelOpen ? 'Hide run details' : 'Show run details'}
          accessibilityState={{ expanded: panelOpen }}
          hitSlop={12}
          onPress={() => setPanelOpen((open) => !open)}
          style={styles.liveHandleArea}
        >
          <View style={styles.liveHandle} />
        </Pressable>
        {panelOpen && loop && (
          <Text
            accessibilityLiveRegion="polite"
            style={[
              styles.rowDetail,
              { color: loop.ready ? tokens.status.success : tokens.status.warning }
            ]}
          >
            {`Rho: ${rhoCue({ moment: 'mid-run', loopReady: loop.ready, loopGapMetres: loop.gap })?.message ?? ''}`}
          </Text>
        )}
        {panelOpen ? <Text style={styles.eyebrow}>{MODE_LABEL[mode]}</Text> : null}
        {panelOpen && panels.questStops ? (
          <View accessibilityLiveRegion="polite">
            <Text style={styles.rowDetail}>{questStopsLine(stops ?? [])}</Text>
            {questTime ? <Text style={styles.rowDetail}>{questTime}</Text> : null}
            {stops?.map((stop) => (
              <Text
                key={stop.id}
                accessibilityLabel={`${stop.title}, ${stop.passed ? 'passed' : 'not passed yet'}`}
                style={styles.rowDetail}
              >
                {`${stop.passed ? '✓' : '○'} ${stop.title}`}
              </Text>
            ))}
          </View>
        ) : null}
        {panelOpen && guide ? (
          <Text style={styles.rowDetail}>{`${guide.name} · ${ROUTE_GUIDE_CAPTION}`}</Text>
        ) : null}
        {panelOpen && ghostStatus ? (
          // Announced politely rather than assertively: it changes every five
          // seconds, and a screen reader interrupting a run to say somebody is
          // four seconds ahead is worse than saying nothing.
          <View
            accessible
            accessibilityLiveRegion="polite"
            accessibilityLabel={ghostStatus.accessibilityLabel}
            style={[styles.ghostCard, { borderColor: tokens.status[ghostStatus.tone] }]}
          >
            <Text style={[styles.ghostHeadline, { color: tokens.status[ghostStatus.tone] }]}>
              {ghostStatus.headline}
            </Text>
            <Text style={styles.ghostDetail}>{ghostStatus.detail}</Text>
          </View>
        ) : null}
        {/* Distance, time, and pace together: mid-run these are read as one
            glance, and all three are provisional until the server validates. */}
        <View style={styles.metricRow}>
          <View style={styles.metricCell}>
            <Text style={styles.metricCellValue}>
              {formatProvisionalDistance(current.distanceMeters)}
            </Text>
            <Text style={styles.metricCellLabel}>Distance</Text>
          </View>
          <View style={styles.metricCell}>
            <Text style={styles.metricCellValue}>{formatProvisionalDuration(clockSeconds)}</Text>
            <Text style={styles.metricCellLabel}>Time</Text>
          </View>
          <View style={styles.metricCell}>
            <Text style={styles.metricCellValue}>{provisionalPace(current)}</Text>
            <Text style={styles.metricCellLabel}>Pace /km</Text>
          </View>
        </View>
        {/* Not a live region: a reading a second would talk over everything else. */}
        {strapLine ? <Text style={styles.privateNote}>{strapLine}</Text> : null}
        {panelOpen && cameraMode !== 'follow' ? (
          <Text style={styles.privateNote}>Tap the locate button to follow you again.</Text>
        ) : null}
        {/* Only when there is something to do about it: a good signal is
            already the green dot under the title. */}
        {panelOpen && status.state !== 'strong' && status.state !== 'paused' ? (
          <View accessibilityLiveRegion="polite" style={styles.liveStatus}>
            <Text style={styles.noticeTitle}>{GPS_LABEL[status.state]}</Text>
            <Text style={styles.noticeCopy}>{status.message}</Text>
            {status.state === 'weak' || status.state === 'gap' ? (
              <>
                <Text style={styles.noticeCopy}>{formatLastClear(status.lastUsableAt, now)}</Text>
                <Text style={styles.noticeCopy}>
                  Head for open sky and keep TURFR open. Your route picks up when the signal is
                  back.
                </Text>
              </>
            ) : null}
          </View>
        ) : null}
        {panelOpen && subscriptionError && (
          <View accessibilityLiveRegion="polite" style={styles.liveStatus}>
            <Text style={styles.noticeCopy}>{subscriptionError}</Text>
          </View>
        )}
        {panelOpen && current.state === 'paused' ? (
          <>
            <Text style={styles.noticeCopy}>
              {recoveredPause
                ? "Your run is still paused. Resume when you're ready."
                : "Run paused. Resume when you're ready."}
            </Text>
            <PrimaryButton label="Resume run" onPress={() => void transition('resumed')} />
          </>
        ) : panelOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pause run"
            onPress={() => void transition('paused')}
            style={({ pressed }) => [
              styles.secondaryButton,
              styles.liveControl,
              pressed && styles.buttonPressed
            ]}
          >
            <Text style={styles.secondaryText}>Pause run</Text>
          </Pressable>
        ) : null}
        {/* Ending a run is the one destructive-feeling action on this screen,
            and the design gives it the weight to match: it needs a hold, so a
            stray tap mid-run can't end it (tip 8). */}
        {panelOpen ? (
          <HoldToConfirmButton
            label="End run"
            hint="Hold to end your run"
            onConfirm={() => void finish()}
          />
        ) : null}
      </View>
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
  const resultMode = resultsHudMode(hudModeOf(current.runStart), detail?.source);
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
  const runId = current.remoteId;
  const openClaim = onOpenMap && runId ? () => onOpenMap(runId) : undefined;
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
      <Text style={styles.recordTitle}>
        {presentation.state === 'validated'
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
          ? 'Your totals are in. Your route stays private, trimmed around your privacy zones.'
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
      <ActivityDetailMap presentation={presentation} localSamples={localSamples} />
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
        <Text
          style={styles.privateNote}
        >{`Rho: ${rhoCue({ moment: 'post-run', status: 'counted', claims: canClaim(resultMode) })?.message ?? ''}`}</Text>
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
      {presentation.state === 'validated' && countedNext(resultMode) ? (
        <Text style={styles.privateNote}>{countedNext(resultMode)}</Text>
      ) : null}
      {presentation.state === 'validated' && canClaim(resultMode) && openClaim ? (
        <PrimaryButton label="Claim it on the Map" onPress={openClaim} />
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
        <Text style={styles.textButton}>Back to home</Text>
      </Pressable>
    </View>
  );
}

export function mergeActivityHistory(
  accountId: string,
  local: readonly ActivitySession[],
  remote: readonly ActivityStatus[]
) {
  const byRemoteId = new Map(remote.map((item) => [item.id, item]));
  const items = local.flatMap((item) => {
    const status = item.remoteId ? byRemoteId.get(item.remoteId)?.status : undefined;
    return status === 'deleted' || item.remoteStatus === 'deleted'
      ? []
      : [status ? { ...item, remoteStatus: status } : item];
  });
  const localRemoteIds = new Set(local.map((item) => item.remoteId));
  for (const item of byRemoteId.values()) {
    if (localRemoteIds.has(item.id) || item.status === 'deleted' || item.status === 'received')
      continue;
    const createdAt = item.createdAt ?? '1970-01-01T00:00:00.000Z';
    items.push({
      id: item.id,
      accountId,
      serverOnly: true,
      movementType: item.movementType ?? 'run',
      state: 'processed',
      remoteId: item.id,
      remoteStatus: item.status,
      // A synced or file run is dated by when it was run (ADR-0020), so a month
      // of watch runs doesn't all show up as today.
      startedAt: item.runStartedAt ?? createdAt,
      updatedAt: createdAt,
      lastHeartbeatAt: createdAt,
      distanceMeters: item.summary?.distanceMeters ?? 0,
      durationSeconds: item.summary?.durationSeconds ?? 0,
      acceptedSamples: item.summary?.pointCount ?? 0
    });
  }
  items.sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
  return { items, details: Object.fromEntries(byRemoteId) };
}

export async function loadActivityHistory(
  accountId: string,
  sync: Pick<ReturnType<typeof createActivitySyncCoordinator>, 'syncPending' | 'listRemote'>
) {
  await sync.syncPending(accountId);
  const [local, remote] = await Promise.all([activityRecorder.list(accountId), sync.listRemote()]);
  return mergeActivityHistory(accountId, local, remote);
}

type ActivityHistorySnapshot = Awaited<ReturnType<typeof loadActivityHistory>>;

export function ActivityHistory({
  accountId,
  cache,
  onOpen,
  onAddFromFile
}: {
  accountId: string;
  cache: {
    peek: () => ActivityHistorySnapshot | undefined;
    load: () => Promise<ActivityHistorySnapshot>;
    invalidate: () => void;
  };
  onOpen: (session: ActivitySession) => void;
  /** Adding a run from a file (ADR-0020). Absent while wearables are held back. */
  onAddFromFile?: () => Promise<RunFileOutcome>;
}) {
  const styles = useAppStyles();
  const [snapshot, setSnapshot] = useState(cache.peek);
  const { items = [], details = {} } = snapshot ?? {};
  const [loading, setLoading] = useState(!snapshot);
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Exclude<RunFileOutcome, { kind: 'canceled' }>>();
  const refreshInFlight = useRef(false);
  const refresh = useCallback(
    async (manual = false) => {
      if (refreshInFlight.current) return;
      refreshInFlight.current = true;
      if (manual || !cache.peek()) setLoading(true);
      setError(undefined);
      if (manual) cache.invalidate();
      try {
        if (!cache.peek()) {
          const local = await activityRecorder.list(accountId).catch(() => undefined);
          if (local) setSnapshot({ items: local, details: {} });
        }
        setSnapshot(await cache.load());
      } catch {
        const local = await activityRecorder.list(accountId).catch(() => undefined);
        if (local) {
          setSnapshot(
            mergeActivityHistory(accountId, local, Object.values(cache.peek()?.details ?? {}))
          );
        }
        setError('Your local history is still safe. Go online to refresh your results.');
      } finally {
        refreshInFlight.current = false;
        setLoading(false);
      }
    },
    [accountId, cache]
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const addFromFile = async () => {
    if (!onAddFromFile || adding) return;
    setAdding(true);
    setAdded(undefined);
    try {
      const outcome = await onAddFromFile();
      if (outcome.kind === 'canceled') return;
      setAdded(outcome);
      if (outcome.kind === 'added') await refresh(true);
    } finally {
      setAdding(false);
    }
  };
  return (
    <View style={styles.history}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Your runs</Text>
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          onPress={() => void refresh(true)}
        >
          <Text style={styles.link}>{loading ? 'Refreshing…' : 'Refresh'}</Text>
        </Pressable>
      </View>
      {onAddFromFile ? (
        <View>
          <Pressable
            hitSlop={TEXT_TAP_SLOP}
            accessibilityRole="button"
            accessibilityState={{ busy: adding, disabled: adding }}
            disabled={adding}
            onPress={() => void addFromFile()}
          >
            <Text style={styles.link}>{adding ? 'Adding your run…' : ADD_RUN_FROM_FILE}</Text>
          </Pressable>
          <Text style={styles.rowDetail}>{RUN_FILE_NOTE}</Text>
        </View>
      ) : null}
      {added && (
        <View
          style={[styles.notice, ...(added.kind === 'failed' ? [styles.warningNotice] : [])]}
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.noticeIcon}>{added.kind === 'failed' ? '!' : '✓'}</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeCopy}>{added.message}</Text>
          </View>
        </View>
      )}
      {loading && !snapshot && <RunCardSkeleton />}
      {error && (
        <View style={[styles.notice, styles.warningNotice]} accessibilityLiveRegion="polite">
          <Text style={styles.noticeIcon}>!</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>You’re offline</Text>
            <Text style={styles.noticeCopy}>{error}</Text>
          </View>
        </View>
      )}
      {!loading && !items.length && !error && (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text style={styles.noticeIcon}>⌁</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>No runs yet</Text>
            <Text style={styles.noticeCopy}>Your saved runs will show here.</Text>
          </View>
        </View>
      )}
      {items.map((item) => {
        const remote = details[item.remoteId ?? ''];
        const metric = activityHistoryMetric(item, remote);
        const from = runSourceLabel(remote?.source, remote?.sourceDevice);
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            onPress={() => onOpen(item)}
            style={styles.historyRow}
          >
            <View style={styles.flexCopy}>
              <Text style={styles.rowTitle}>
                {item.movementType.charAt(0).toUpperCase() + item.movementType.slice(1)}
                {(!item.serverOnly || details[item.remoteId ?? '']?.summary) &&
                  ` · ${(metric.distanceMeters / 1_000).toFixed(2)} km`}
              </Text>
              <Text style={styles.rowDetail}>
                {item.state === 'failed' && !item.remoteStatus
                  ? 'Not sent yet. Refresh to try again.'
                  : `${activityHistoryLabel(item.remoteStatus)}${
                      item.serverOnly && !details[item.remoteId ?? '']?.summary
                        ? ''
                        : ` · ${metric.detail}`
                    }`}
              </Text>
              {from ? <Text style={styles.rowDetail}>{from}</Text> : null}
            </View>
            <Text style={styles.link}>View ›</Text>
          </Pressable>
        );
      })}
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
    const geometry = derivedRoute[0]?.data.features[0]?.geometry;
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
    : localRoute.length > 0 && localCenter
      ? localRoute
      : [];
  const activeCenter = isDerived ? derivedCenter : localCenter;

  if (!activeRoute.length || !activeCenter) {
    return null;
  }

  return (
    <View style={stylesForResultMap.container}>
      <MapSurface
        localLayers={activeRoute}
        accessibilityLabel={isDerived ? 'Your checked private run route.' : 'Your run route.'}
        initialCenter={activeCenter as LngLat}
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
  container: { height: 240, marginBottom: space.md, overflow: 'hidden' as const }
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
