import { ProgressionBadge } from '../components/ProgressionBadge';
import { radius, space } from '@runsphere/ui';
import { FloatingButton } from '../components/FloatingButton';
import { FloatingSurface } from '../components/FloatingSurface';
import { GoButton } from '../components/GoButton';
import { NavigationIcon } from '../components/NavigationIcon';
import Svg, { Path } from 'react-native-svg';
import { linesFromGeometry } from './run-detail-layout-model';
import { routeThumbnailPath } from './run-log-model';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { CountUp } from '../components/CountUp';
import { MaskReveal } from '../components/MaskReveal';
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
  type CameraRef,
  type MapRef,
  type StyleSpecification,
  type ViewStateChangeEvent
} from '@maplibre/maplibre-react-native';
import type {
  Profile,
  ProgressionSummary,
  TerritoryClaim,
  TerritoryClaimActivityItem,
  TerritoryClaimBounds,
  TerritoryClaimHistoryResponse,
  TerritoryClaimSummary,
  TerritoryCluster,
  TerritoryEvent,
  TerritoryLeaderboardResponse,
  TerritoryRecommendation
} from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dockClearance } from '../navigation/dock';
import { useAppTheme } from '../theme/theme';
import { resolveMapRenderPlan } from '../maps/map-config';
import {
  cachedTurfWorldStyle,
  hasTurfWorldStyle,
  loadTurfWorldStyle
} from '../maps/turf-world-style-cache';
import { ClaimSpread } from '../maps/ClaimSpread';
import { SPREAD_MS, SPREAD_SETTLE_MS } from '../maps/claim-spread-model';
import { PulsingLineLayer } from '../maps/PulsingLineLayer';
import { useTurfPosition } from '../maps/use-turf-position';
import { CrewAvatar } from '../components/CrewMascot';
import { crewForAvatar, INITIALS_AVATAR } from '../crew';
import { TurfHolder, TurfStats } from './TurfSummary';
import { TerritoryDetailScreen } from './TerritoryDetailScreen';
import { GhostRaceSheet } from './GhostRaceSheet';
import type { RunnerSelection } from './RunnerProfileSheet';
import { MapCredit } from '../maps/MapCredit';
import { seasonDaysLeft } from './home-progression-model';
import {
  dashboardPreviewEnabled,
  previewProgression,
  previewClaimHistory,
  previewClaims,
  previewGhostTrace
} from './dashboard-preview';
import { ghostOffer, type GhostRun } from './ghost-race-model';
import { ghostRaceHint } from './run-mode-model';
import { CLAIM_PUBLISHES_NOTICE, FIRST_CLAIM_PRIVACY_PROMPT } from '@runsphere/domain';
import {
  TIER_HINT,
  formatArea,
  formatTurfPoints,
  isContested,
  activeEvents,
  efficiencyLabel,
  eventFeatures,
  eventLine,
  leaderboardRows,
  TRUNCATED_NOTE,
  boundsAround,
  boundsFrom,
  boundsContain,
  CLAIM_GRID_ZOOM,
  claimsInBounds,
  mapDataTier,
  TURF_OVERVIEW_ZOOM,
  TURF_STREET_ZOOM,
  turfCount,
  paddedClaimBounds,
  type MapDataTier,
  TURF_LEGEND,
  captureCelebration,
  claimableRunId as pickClaimableRun,
  rememberSettledClaim,
  settledClaimFor,
  claimFeatures,
  claimGridFeatures,
  CONTESTED_COLOUR,
  claimMarkers,
  clusterMarkers,
  detailTierFor,
  recommendationLine,
  showsClusters,
  mapPixelDistance,
  spacedClaimAvatars,
  summaryLine,
  takeoverLine,
  targetPaceLabel,
  worthRefetching,
  ZONE_FILTERS,
  filterClaims,
  zoneFilterSummary,
  type CaptureCelebration,
  type ZoneFilter,
  claimFailureNotice
} from './territory-claim-model';
import type { GameWorldPalette } from '../theme/game-world';
import { themedZoneColour, zoneColourExpression } from '../theme/colour-themes';
import { useGameWorld } from '../theme/use-game-world';
import { MapLoadingCover, useMapLoadingCover } from '../maps/MapLoadingCover';
import { shouldShowTurfStory } from './turf-story-model';
import { setMapBuildings, useMapBuildings } from '../maps/map-preferences';
import { TEXT_TAP_SLOP } from '../components/touch';
import { haptic } from '../haptics';

/**
 * Turf — the territory map (Phase 5, milestone 5.1; ADR-0011).
 *
 * A globe you can spin and zoom into, with the ground people hold drawn on it
 * and their avatars sitting in the middle of it, in the manner of the reference
 * design. Run a closed loop to claim ground; run somebody else's loop faster to
 * take it.
 *
 * **This screen names people.** That is the reversal ADR-0011 records, and the
 * note under the map says so in the app's own words rather than leaving somebody
 * to work out what a map of their neighbourhood with names on it is recording.
 */
export interface TurfScreenProps {
  requestedRunId?: string;
  readonly api: MobileApiClient;
  readonly accountId?: string;
  readonly onBackToRun?: () => void;
  readonly onOpenRun?: () => void;
  readonly onClaimed?: () => void;
  readonly onOpenProfile?: () => void;
  readonly onOpenRunner?: (runner: RunnerSelection) => void;
  /**
   * Leaves the tab to start a run with a ghost on the map. Optional, so a
   * caller that has nowhere to send the runner simply never shows the button.
   */
  readonly onGhostRace?: (run: GhostRun) => void;
  /**
   * The runner picked Ghost Race on the Run tab (M9 9.6) and came here to
   * choose whose ground to race, so the map says what to tap.
   */
  readonly ghostHint?: boolean;
  readonly onSessionExpired?: () => void;
  /**
   * While briefly retained behind another tab, pause GPS, pulses and the
   * back handler. Refresh on return even if this screen stayed mounted.
   */
  readonly visible?: boolean;
  /** Plays the How Turf works story (TurfStoryScreen). */
  readonly onOpenStory?: () => void;
  /**
   * Set while the first-run spotlight tour is up: the story waits rather than
   * stacking a second tour on top of the first.
   */
  readonly storyBlocked?: boolean;
}

/** Mumbai, so an empty first launch opens somewhere rather than at null island. */
/** Shivaji Park: where the map opens until it knows where you are. */
const INITIAL_CENTRE: [number, number] = [72.8384, 19.027];
/** How long the Map tab waits for the dark style before drawing the plain one. */
const STYLE_WAIT_MS = 2500;

/**
 * Keep the last view in memory for this account so releasing the hidden native
 * map doesn't leave a blank overlay on return while fresh data loads.
 */
interface TurfVisit {
  accountId: string;
  claims: readonly TerritoryClaim[];
  clusters: readonly TerritoryCluster[];
  truncated: boolean;
  mapNote: string;
  summary: TerritoryClaimSummary | undefined;
  feed: readonly TerritoryClaimActivityItem[];
  events: readonly TerritoryEvent[];
  board: TerritoryLeaderboardResponse | undefined;
}
let lastVisit: TurfVisit | undefined;

/**
 * Where the camera was, so the map reopens there rather than on Mumbai. Same
 * rules as `lastVisit`: per account, in memory only.
 */
interface TurfCamera {
  center: [number, number];
  zoom: number;
  bearing: number;
  /** The tilt the runner left it at: 0 when they switched to 2D. */
  pitch?: number;
  bounds?: TerritoryClaimBounds;
  locationHandled?: boolean;
}
let lastCamera: (TurfCamera & { accountId: string }) | undefined;

/**
 * How far past the top of the screen a camera at TILT_PITCH sees, as a
 * multiple of half the screen height. Only sizes the first request; the map's
 * own bounds take over once it has drawn.
 */
const PITCH_NORTH_REACH = 1.8;
const TILT_PITCH = 52;
/** How long the switch between 2D and 3D takes: long enough to see the street rise. */
const TILT_MS = 650;
const MOVE_TO_AREA_MS = 450;

export function TurfScreen({
  api,
  requestedRunId,
  accountId,
  onBackToRun,
  onOpenRun,
  onClaimed,
  onOpenProfile,
  onOpenRunner,
  onGhostRace,
  ghostHint = false,
  onSessionExpired,
  visible = true,
  onOpenStory,
  storyBlocked = false
}: TurfScreenProps) {
  const { tokens, reduceMotion, colorScheme } = useAppTheme();
  const world = useGameWorld();
  const styles = useMemo(() => createStyles(tokens, world), [tokens, world]);
  const dockOffset = dockClearance(useSafeAreaInsets().bottom);
  const buildings = useMapBuildings();
  const day = colorScheme === 'light';
  const renderPlan = useMemo(() => resolveMapRenderPlan(), []);
  const providerUrl = renderPlan.kind === 'provider' ? renderPlan.provider.styleUrl : undefined;
  const cameraRef = useRef<CameraRef>(null);
  const restoreLocationZoom = useRef(false);
  const [recenterRequest, setRecenterRequest] = useState(0);
  const mapRef = useRef<MapRef>(null);
  const [styleReady, setStyleReady] = useState(
    () => !providerUrl || hasTurfWorldStyle(providerUrl)
  );
  /** Bumped when the download lands, so the derived style below is read again. */
  const [styleLoads, setStyleLoads] = useState(0);
  /** The restyled map failed to load once; draw the provider's own style instead. */
  const [styleFailed, setStyleFailed] = useState(false);
  const [providerMapFailed, setProviderMapFailed] = useState(false);
  const worldStyle = useMemo<StyleSpecification | undefined>(
    () =>
      providerUrl && !styleFailed
        ? cachedTurfWorldStyle(providerUrl, { scheme: colorScheme, buildings })
        : undefined,
    // styleLoads: re-read the cache once the download has landed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buildings, colorScheme, providerUrl, styleFailed, styleLoads]
  );
  const turfMapKey = worldStyle
    ? `turf-world-${colorScheme}-${buildings ? '3d' : 'flat'}`
    : 'provider';
  const turfCover = useMapLoadingCover(turfMapKey);
  const [following, setFollowing] = useState(false);
  const [mapInfoOpen, setMapInfoOpen] = useState(false);
  /** The bottom card's height, so the map buttons can sit just above it. */
  const [sheetHeight, setSheetHeight] = useState(0);
  const [intelRevision, setIntelRevision] = useState(0);
  const [viewport, setViewport] = useState<TerritoryClaimBounds>();
  const [profile, setProfile] = useState<Profile>();
  const [progression, setProgression] = useState<ProgressionSummary>();

  // What this runner saw on their last visit, drawn at once while fresh data loads.
  const [restored] = useState(() =>
    !dashboardPreviewEnabled && accountId && lastVisit?.accountId === accountId
      ? lastVisit
      : undefined
  );
  const [startCamera] = useState<TurfCamera>(() =>
    !dashboardPreviewEnabled && accountId && lastCamera?.accountId === accountId
      ? lastCamera
      : {
          center: INITIAL_CENTRE,
          zoom: TURF_STREET_ZOOM,
          bearing: 0,
          // Tilted only with 3D buildings on, as the run map does.
          pitch: buildings ? TILT_PITCH : 0
        }
  );
  // A location fix after remount must respect a view the runner already chose.
  const initialLocationHandled = useRef(startCamera.locationHandled ?? false);
  const [bearing, setBearing] = useState(startCamera.bearing);
  // History and map style changes remount the native view. Keep its last settled
  // position here so the selected zone is still on screen when it comes back.
  const [center, setCenter] = useState(startCamera.center);
  const [pitch, setPitch] = useState(startCamera.pitch ?? 0);
  const tilted = pitch > 0;
  const toggleTilt = () => {
    const next = tilted ? 0 : TILT_PITCH;
    setPitch(next);
    cameraRef.current?.setStop({ pitch: next, duration: reduceMotion ? 0 : TILT_MS });
  };
  const [claims, setClaims] = useState<readonly TerritoryClaim[]>(
    dashboardPreviewEnabled ? previewClaims : (restored?.claims ?? [])
  );
  const [truncated, setTruncated] = useState(restored?.truncated ?? false);
  const [mapRead, setMapRead] = useState<'loading' | 'ready' | 'failed'>(
    dashboardPreviewEnabled ? 'ready' : 'loading'
  );
  const [summary, setSummary] = useState<TerritoryClaimSummary | undefined>(
    dashboardPreviewEnabled
      ? { claimCount: 7, totalAreaSqm: 84_000, lostCount: 1 }
      : restored?.summary
  );
  const [feed, setFeed] = useState<readonly TerritoryClaimActivityItem[]>(restored?.feed ?? []);
  const [mapNote, setMapNote] = useState(
    dashboardPreviewEnabled
      ? 'Sample territories'
      : (restored?.mapNote ?? 'Territory shows the loops people ran and the holder’s name.')
  );
  const [zoom, setZoom] = useState(startCamera.zoom);
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<string>();
  /** The zone bar: which ground is drawn, and the name being looked for. */
  const [zoneFilter, setZoneFilter] = useState<ZoneFilter>('all');
  const [claimableRunId, setClaimableRunId] = useState<string>();
  const [claimRoute, setClaimRoute] = useState<{ id: string; path?: string }>();
  useEffect(() => {
    if (!claimableRunId || claimableRunId !== requestedRunId) return;
    let active = true;
    const inspectRun = async () => {
      try {
        const detail = await api.activityStatus(claimableRunId);
        const outline =
          detail.status === 'derived'
            ? routeThumbnailPath(linesFromGeometry(detail.geometry) ?? null, 80)
            : null;
        if (active)
          setClaimRoute({ id: claimableRunId, ...(outline?.path ? { path: outline.path } : {}) });
      } catch {
        if (active) setClaimRoute({ id: claimableRunId });
      }
    };
    void inspectRun();
    return () => {
      active = false;
    };
  }, [api, claimableRunId, requestedRunId]);
  const [claiming, setClaiming] = useState(false);
  const [clusters, setClusters] = useState<readonly TerritoryCluster[]>(restored?.clusters ?? []);
  const [history, setHistory] = useState<TerritoryClaimHistoryResponse | null>();
  const [historyRetry, setHistoryRetry] = useState(0);
  /**
   * The claim whose ghost is being confirmed.
   *
   * Only an id, not the claim: the sheet fetches the trace itself, and holding
   * a copy of the claim here would let the two drift apart if the map
   * refreshed underneath.
   */
  const [ghostClaimId, setGhostClaimId] = useState<string>();
  const [recommendations, setRecommendations] = useState<readonly TerritoryRecommendation[]>();
  const [recommendationNote, setRecommendationNote] = useState('');
  const [notEnoughRuns, setNotEnoughRuns] = useState(false);
  const [celebration, setCelebration] = useState<CaptureCelebration>();
  /**
   * Ground claimed a moment ago. While it spreads, the map keeps the claims it
   * had before (`before`), so a holder just beaten is still there to be covered.
   * After that it stands in until the next read brings the new map.
   */
  const [spread, setSpread] = useState<{
    claim: TerritoryClaim;
    before: readonly TerritoryClaim[];
    playing: boolean;
    startsAt: number;
  }>();
  // Timed here and not in the layer: zooming out takes the layer away, and the
  // map must not be left on the earlier claims.
  useEffect(() => {
    if (!spread?.playing) return;
    const timer = setTimeout(
      () => setSpread((now) => now && { ...now, playing: false }),
      Math.max(0, spread.startsAt + SPREAD_MS + SPREAD_SETTLE_MS - Date.now())
    );
    return () => clearTimeout(timer);
  }, [spread]);
  const latestClaims = useRef(claims);
  useEffect(() => {
    latestClaims.current = claims;
  }, [claims]);
  const [showDetail, setShowDetail] = useState(false);
  const [privacyPrompt, setPrivacyPrompt] = useState(false);
  const [events, setEvents] = useState<readonly TerritoryEvent[]>(restored?.events ?? []);
  const [board, setBoard] = useState<TerritoryLeaderboardResponse | undefined>(restored?.board);
  useEffect(() => {
    if (dashboardPreviewEnabled || !accountId) return;
    lastVisit = { accountId, claims, clusters, truncated, mapNote, summary, feed, events, board };
  }, [accountId, board, claims, clusters, events, feed, mapNote, summary, truncated]);
  const { position, requestPosition } = useTurfPosition(
    visible && Boolean(providerUrl) && !showDetail && !ghostClaimId,
    dashboardPreviewEnabled
  );
  const lastBounds = useRef<TerritoryClaimBounds | undefined>(undefined);
  const viewportTier = useRef<MapDataTier | undefined>(undefined);
  // Reuse the same query for nearby views. ApiReadCache owns the data, its
  // 20-second expiry, in-flight deduplication and invalidation on writes.
  const claimCoverage = useRef<TerritoryClaimBounds | undefined>(undefined);
  // A dense area should pay for a truncated padded read at most once while
  // the runner stays nearby. Try the margin again after a substantial move.
  const denseBounds = useRef<TerritoryClaimBounds | undefined>(undefined);
  const viewportRequest = useRef(0);
  const viewportTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    if (!providerUrl || hasTurfWorldStyle(providerUrl)) return;
    let current = true;
    // Hold the map back until the dark style is in hand, so it's built once
    // rather than drawn plain and rebuilt. A slow style server must not leave
    // the tab blank, so after a short wait it draws the plain map anyway.
    const fallback = setTimeout(() => {
      if (current) setStyleReady(true);
    }, STYLE_WAIT_MS);
    void loadTurfWorldStyle(providerUrl, { scheme: colorScheme, buildings }).then(() => {
      if (!current) return;
      clearTimeout(fallback);
      setStyleLoads((count) => count + 1);
      setStyleReady(true);
    });
    return () => {
      current = false;
      clearTimeout(fallback);
    };
    // Only the first download matters; variants are built from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerUrl]);

  useEffect(() => {
    if (!visible || !styleReady || !position || showDetail || ghostClaimId || !cameraRef.current)
      return;
    if (!following && (initialLocationHandled.current || dashboardPreviewEnabled)) return;
    initialLocationHandled.current = true;
    cameraRef.current.setStop({
      center: position.center,
      ...(following ? { bearing: position.bearing } : {}),
      ...(restoreLocationZoom.current
        ? { zoom: TURF_STREET_ZOOM, pitch: buildings ? TILT_PITCH : 0, bearing: 0 }
        : {}),
      duration: reduceMotion ? 0 : 450
    });
    restoreLocationZoom.current = false;
  }, [
    buildings,
    following,
    ghostClaimId,
    position,
    recenterRequest,
    reduceMotion,
    showDetail,
    styleReady,
    visible
  ]);

  useEffect(() => {
    // Hidden behind another tab, the back button belongs to that tab.
    if (!visible || (!mapInfoOpen && !selected)) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mapInfoOpen) setMapInfoOpen(false);
      else if (ghostClaimId) setGhostClaimId(undefined);
      else if (showDetail) setShowDetail(false);
      else if (selected) setSelected(undefined);
      else return false;
      return true;
    });
    return () => listener.remove();
  }, [ghostClaimId, mapInfoOpen, selected, showDetail, visible]);

  useEffect(() => {
    if (dashboardPreviewEnabled) return;
    let active = true;
    void Promise.resolve()
      .then(() => api.getProfile())
      .then((value) => {
        if (active) setProfile(value);
      })
      .catch(() => undefined);
    void Promise.resolve()
      .then(() => api.getProgressionSummary())
      .then((value) => {
        if (active) setProgression(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadClaims = useCallback(
    async (bounds: TerritoryClaimBounds, grid: boolean) => {
      const request = ++viewportRequest.current;
      const latest = () => mounted.current && request === viewportRequest.current;
      try {
        // Keep the grid's entire ring budget for visible claims.
        const coverage = claimCoverage.current;
        let asked = bounds;
        if (!grid && worthRefetching(denseBounds.current, bounds, 0.5)) {
          denseBounds.current = undefined;
          asked =
            coverage && boundsContain(coverage, bounds) && !worthRefetching(coverage, bounds, 0.5)
              ? coverage
              : paddedClaimBounds(bounds);
          claimCoverage.current = asked;
        }
        let response = await api.getTerritoryClaims(asked, grid);
        if (!latest()) return;
        // Large offscreen claims can crowd out smaller visible ones at the cap.
        if (asked !== bounds && response.truncated) {
          claimCoverage.current = undefined;
          denseBounds.current = bounds;
          asked = bounds;
          response = await api.getTerritoryClaims(asked, grid);
          if (!latest()) return;
        }
        const inView = asked === bounds ? response.claims : claimsInBounds(response.claims, bounds);
        setClaims((shown) =>
          shown.length === inView.length && shown.every((claim, index) => claim === inView[index])
            ? shown
            : inView
        );
        setTruncated(response.truncated);
        setMapNote(response.mapNote);
        setMapRead('ready');
      } catch {
        // A failed viewport fetch leaves the ground already drawn in place
        // rather than blanking the map: a map that empties on a dropped
        // request reads as "nobody holds anything here".
        if (latest()) setMapRead('failed');
      }
    },
    [api]
  );

  const loadMine = useCallback(async () => {
    try {
      const [mine, runs, eventList] = await Promise.all([
        api.getTerritoryClaimSummary(),
        // Claiming is something a person does, not something that happens to
        // them: a run only reaches the map when they say so (ADR-0011).
        api.listActivities('current').catch(() => []),
        api.getTerritoryEvents().catch(() => ({ data: [] }))
      ]);
      if (!mounted.current) return;
      setSummary(mine);
      setEvents(eventList.data);
      const candidate = pickClaimableRun(runs, requestedRunId);
      setClaimableRunId(candidate);
      if (requestedRunId && !candidate) {
        const alreadyClaimed = runs.some(
          (run) => run.id === requestedRunId && run.territoryClaimed
        );
        if (!alreadyClaimed)
          setNotice('This run has no claim ready. Check your runs to see where it’s at.');
      }
    } catch {
      // The map is the point of the screen; a failed sidebar must not take it
      // down with it.
    }
  }, [api, requestedRunId]);

  // Also runs each time the tab is shown again, so a run claimed elsewhere
  // shows up here; nothing is fetched while it sits hidden.
  useEffect(() => {
    if (!dashboardPreviewEnabled && visible) void loadMine();
  }, [loadMine, visible]);

  const loadClusters = useCallback(
    async (bounds: TerritoryClaimBounds) => {
      const request = ++viewportRequest.current;
      try {
        const response = await api.getTerritoryClusters(bounds);
        if (mounted.current && request === viewportRequest.current) {
          setClusters(response.clusters);
          setMapRead('ready');
        }
      } catch {
        if (mounted.current && request === viewportRequest.current) setMapRead('failed');
      }
    },
    [api]
  );

  const loadViewport = useCallback(
    (next: TerritoryClaimBounds, tier: MapDataTier) => {
      setMapRead('loading');
      viewportTier.current = tier;
      if (tier === 'clusters') return loadClusters(next);
      return loadClaims(next, tier === 'grid');
    },
    [loadClaims, loadClusters]
  );

  useEffect(
    () => () => {
      clearTimeout(viewportTimer.current);
      viewportRequest.current += 1;
    },
    [visible]
  );

  const onRegionChanged = (event: { nativeEvent: ViewStateChangeEvent }) => {
    if (!visible) return;
    const { bounds, center, zoom: nextZoom } = event.nativeEvent;
    setCenter([center[0], center[1]]);
    setZoom(nextZoom);
    setBearing(event.nativeEvent.bearing ?? 0);
    // A two-finger tilt counts too, so the button always offers the other view.
    const nextPitch = event.nativeEvent.pitch ?? pitch;
    setPitch(nextPitch);
    if (dashboardPreviewEnabled) return;
    const next = boundsFrom(bounds);
    if (accountId)
      lastCamera = {
        accountId,
        bounds: next,
        locationHandled: initialLocationHandled.current,
        center: [center[0], center[1]],
        zoom: nextZoom,
        bearing: event.nativeEvent.bearing ?? 0,
        pitch: nextPitch
      };
    const dataTier = mapDataTier(nextZoom);
    // Re-filter buffered claims on every settled move. Other tiers retain the
    // original movement threshold because they use exact viewport requests.
    const threshold = dataTier === 'claims' && !denseBounds.current ? 0 : 0.25;
    if (viewportTier.current === dataTier && !worthRefetching(lastBounds.current, next, threshold))
      return;
    clearTimeout(viewportTimer.current);
    setMapRead('loading');
    lastBounds.current = next;
    viewportTier.current = dataTier;
    viewportRequest.current += 1;
    viewportTimer.current = setTimeout(() => {
      setViewport(next);
      void loadViewport(next, dataTier);
    }, 180);
  };

  // Ask for the ground under the opening camera straight away, in parallel
  // with the style and tiles, rather than after the map's first region event.
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const firstViewport = useRef({ width: screenWidth, height: screenHeight });
  useEffect(() => {
    if (dashboardPreviewEnabled || !providerUrl) return;
    const next =
      startCamera.bounds ??
      boundsAround(
        startCamera.center,
        startCamera.zoom,
        firstViewport.current,
        startCamera.pitch ? PITCH_NORTH_REACH : 1
      );
    lastBounds.current = next;
    setViewport(next);
    void loadViewport(next, mapDataTier(startCamera.zoom));
  }, [loadViewport, providerUrl, startCamera]);

  // The first time this runner opens the map, the story plays once (plan, Feature A).
  const storyChecked = useRef(false);
  useEffect(() => {
    if (!visible || storyBlocked || !accountId || !onOpenStory || dashboardPreviewEnabled) return;
    if (storyChecked.current) return;
    storyChecked.current = true;
    let current = true;
    void shouldShowTurfStory(accountId).then((show) => {
      if (current && show) onOpenStory();
    });
    return () => {
      current = false;
    };
  }, [accountId, onOpenStory, storyBlocked, visible]);

  // Coming back from another tab: the ground may have changed while hidden.
  const wasVisible = useRef(visible);
  useEffect(() => {
    const returning = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (returning && !dashboardPreviewEnabled && lastBounds.current) {
      setViewport(lastBounds.current);
      void loadViewport(lastBounds.current, mapDataTier(zoom));
    }
  }, [loadViewport, visible, zoom]);

  const tier = detailTierFor(zoom);
  const clustered = showsClusters(tier);
  useEffect(() => {
    if (!visible || !mapInfoOpen || dashboardPreviewEnabled) return;
    let active = true;
    void api.getTerritoryClaimActivity().then(
      ({ data }) => {
        if (active) setFeed(data);
      },
      () => undefined
    );
    void api.getTerritoryLeaderboard().then(
      (leaderboard) => {
        if (active) setBoard(leaderboard);
      },
      () => undefined
    );
    return () => {
      active = false;
    };
  }, [api, intelRevision, mapInfoOpen, visible]);

  useEffect(() => {
    if (!visible || !mapInfoOpen || !viewport || clustered || dashboardPreviewEnabled) return;
    let active = true;
    setRecommendations(undefined);
    setRecommendationNote('');
    setNotEnoughRuns(false);
    void api.getTerritoryRecommendations(viewport).then(
      (response) => {
        if (!active) return;
        setRecommendations(response.data);
        setRecommendationNote(response.note);
        setNotEnoughRuns(response.unavailableReason === 'not_enough_runs');
      },
      () => {
        if (active) setRecommendations([]);
      }
    );
    return () => {
      active = false;
    };
  }, [api, clustered, intelRevision, mapInfoOpen, viewport, visible]);
  /**
   * The bar narrows what is drawn, not what was loaded: the summary line below
   * still counts everything in the viewport, so a filter that hides every zone
   * reads as a filter rather than as empty ground.
   */
  const drawnClaims = spread?.playing ? spread.before : claims;
  const visibleClaims = useMemo(
    () => filterClaims(drawnClaims, zoneFilter),
    [drawnClaims, zoneFilter]
  );
  const spreadClaim =
    spread && !clustered && (spread.playing || claims === spread.before) ? spread.claim : undefined;
  const spreadGround = useMemo(
    () =>
      spreadClaim ? claimFeatures(filterClaims([spreadClaim], zoneFilter)).features[0] : undefined,
    [spreadClaim, zoneFilter]
  );
  const features = useMemo(
    () => claimFeatures(clustered ? [] : visibleClaims),
    [visibleClaims, clustered]
  );
  const showGrid = zoom >= CLAIM_GRID_ZOOM;
  const gridFeatures = useMemo(
    () => claimGridFeatures(showGrid ? visibleClaims : []),
    [showGrid, visibleClaims]
  );
  const hasPulse =
    !clustered && visibleClaims.some((claim) => isContested(claim) || claim.revengeAvailable);
  const markers = useMemo(
    () => (clustered ? [] : claimMarkers(visibleClaims)),
    [visibleClaims, clustered]
  );
  const avatarIds = useMemo(
    () => (tier === 'street' ? spacedClaimAvatars(markers, Math.floor(zoom * 2) / 2) : undefined),
    [markers, tier, zoom]
  );
  const bubbles = useMemo(() => {
    if (!clustered) return [];
    if (!dashboardPreviewEnabled) return clusterMarkers(clusters);
    return clusterMarkers([
      {
        centroid: INITIAL_CENTRE,
        claimCount: previewClaims.length,
        holderCount: new Set(previewClaims.map(({ owner }) => owner.id)).size,
        totalAreaSqm: previewClaims.reduce((total, claim) => total + claim.areaSqm, 0),
        includesSelf: true
      }
    ]);
  }, [clusters, clustered]);
  const showPosition =
    position &&
    !bubbles.some(
      (bubble) => mapPixelDistance(bubble.lngLat, position.center, zoom) < bubble.size / 2 + 8
    );
  const onlyBubble = bubbles.length === 1 ? bubbles[0] : undefined;
  const zoneCount = clustered
    ? bubbles.reduce((total, bubble) => total + bubble.claimCount, 0)
    : claims.length;
  const shownCount = clustered ? zoneCount : visibleClaims.length;
  const countLabel = turfCount(shownCount, zoneCount, !clustered && truncated);
  const status =
    mapRead === 'failed'
      ? 'Could not refresh the map.'
      : mapRead === 'loading'
        ? 'Loading turf…'
        : clustered
          ? countLabel
          : zoneFilterSummary(zoneFilter, shownCount, zoneCount);
  const chosen = useMemo(() => claims.find((claim) => claim.id === selected), [claims, selected]);
  const chosenMarker = chosen ? claimMarkers([chosen])[0] : undefined;
  const live = useMemo(() => activeEvents(events, new Date()), [events]);
  const liveEventFeatures = useMemo(() => eventFeatures(live), [live]);
  const boardRows = useMemo(() => (board ? leaderboardRows(board) : []), [board]);

  // A territory's story is fetched only when somebody opens it. Loading it for
  // every claim on screen would be hundreds of requests to draw one card.
  useEffect(() => {
    if (!selected) {
      setHistory(undefined);
      return;
    }
    if (dashboardPreviewEnabled) {
      const claim = previewClaims.find((entry) => entry.id === selected);
      setHistory(claim ? previewClaimHistory(claim) : undefined);
      return;
    }
    setHistory(undefined);
    let current = true;
    void api
      .getTerritoryClaimHistory(selected)
      .then((next) => {
        if (current && mounted.current) setHistory(next);
      })
      .catch(() => {
        if (current && mounted.current) setHistory(null);
      });
    return () => {
      current = false;
    };
  }, [api, selected, historyRetry]);

  const recenter = async () => {
    restoreLocationZoom.current = true;
    setRecenterRequest((request) => request + 1);
    setFollowing(true);
    setNotice('');
    try {
      if (position || (await requestPosition())) return;
    } catch {
      // Browsing remains available when location services cannot start.
    }
    setFollowing(false);
    restoreLocationZoom.current = false;
    setNotice('Turn on location access to see yourself on the map.');
  };

  const moveToArea = (center: [number, number], zoom = TURF_OVERVIEW_ZOOM) => {
    initialLocationHandled.current = true;
    setFollowing(false);
    restoreLocationZoom.current = false;
    cameraRef.current?.setStop({
      center,
      zoom,
      pitch: 0,
      bearing: 0,
      duration: reduceMotion ? 0 : MOVE_TO_AREA_MS
    });
  };

  /** Claimed ground off the screen, or too far out to see, is brought into view first. */
  const showSpread = (claim: TerritoryClaim) => {
    const inView =
      viewportTier.current !== 'clusters' &&
      Boolean(lastBounds.current && claimsInBounds([claim], lastBounds.current).length);
    if (!inView) moveToArea(claim.centroid);
    setSpread({
      claim,
      before: latestClaims.current,
      playing: !reduceMotion,
      startsAt: Date.now() + (inView ? 0 : MOVE_TO_AREA_MS)
    });
  };

  const hudProgression = dashboardPreviewEnabled ? previewProgression : progression;

  // A full page rather than a taller sheet: the story of a piece of ground is
  // the point of this screen, and it does not belong squeezed under a map.
  // The confirmation is a screen of its own rather than a sheet over the
  // detail page, because opening it spends one of three ghost views an hour —
  // that is a decision, and a decision should not look like a tooltip.
  if (ghostClaimId && chosen && onGhostRace)
    return (
      <View style={[styles.root, styles.detailFrame, { paddingBottom: dockOffset }]}>
        <GhostRaceSheet
          api={api}
          claimId={ghostClaimId}
          holderName={chosen.owner.displayName}
          {...(dashboardPreviewEnabled && chosen.id === previewGhostTrace.claimId
            ? { previewTrace: previewGhostTrace }
            : {})}
          onStart={(run) => {
            setGhostClaimId(undefined);
            onGhostRace(run);
          }}
          onCancel={() => setGhostClaimId(undefined)}
          onSessionExpired={onSessionExpired ?? (() => setGhostClaimId(undefined))}
        />
      </View>
    );

  if (showDetail && chosen)
    return (
      <View style={[styles.root, { paddingBottom: dockOffset }]}>
        <TerritoryDetailScreen
          headerAction={<ProgressionBadge summary={hudProgression} turf hud={world.hud} />}
          onRetry={() => setHistoryRetry((count) => count + 1)}
          claim={chosen}
          history={history}
          onBack={() => setShowDetail(false)}
          {...(onGhostRace && ghostOffer(chosen, summary?.ghostRacesLeft).kind === 'available'
            ? { onGhostRace: () => setGhostClaimId(chosen.id) }
            : {})}
          {...(onOpenRun ? { onRunHere: onOpenRun } : {})}
        />
      </View>
    );

  const playerName = dashboardPreviewEnabled ? 'Maya Chen' : (profile?.displayName ?? 'Runner');
  const avatarKey = dashboardPreviewEnabled ? 'loop-1' : profile?.cosmetic?.avatarKey;
  const targetPace = chosen && targetPaceLabel(chosen.speedMps);
  const sheetOpen = Boolean(chosen || claimableRunId || notice || celebration);
  const ghost = chosen && onGhostRace ? ghostOffer(chosen, summary?.ghostRacesLeft) : undefined;
  const selectClaim = (id: string) => {
    setMapInfoOpen(false);
    setSelected(id);
    const claim = claims.find((item) => item.id === id);
    if (claim && zoom < 13.5) moveToArea(claim.centroid, 14);
  };

  return (
    <View style={styles.root}>
      <View style={styles.mapWrap}>
        {renderPlan.kind === 'provider' && !styleReady ? (
          <View
            accessible
            accessibilityLabel="Loading the map"
            style={[StyleSheet.absoluteFill, styles.mapPending]}
          />
        ) : renderPlan.kind === 'provider' && !providerMapFailed ? (
          <>
            <Map
              // Remount when the style changes (day/night, 3D on/off, or the
              // provider fallback). Swapping the style on a live map reloads it
              // and drops the GeoJSON layers already added, so held ground
              // and event areas vanished while the marker views stayed.
              key={turfMapKey}
              // Keep the native view under the loading cover until it paints the map.
              androidView="texture"
              onDidFinishRenderingMap={turfCover.markDrawn}
              onDidFinishRenderingMapFully={turfCover.markDrawn}
              ref={mapRef}
              accessibilityLabel="Territory map. Areas people hold, with their names."
              style={StyleSheet.absoluteFill}
              mapStyle={worldStyle ?? renderPlan.provider.styleUrl}
              attribution={false}
              logo={false}
              compass={false}
              scaleBar={false}
              onPress={({ nativeEvent }) => {
                void mapRef.current
                  ?.queryRenderedFeatures(nativeEvent.point, { layers: ['turf-claims-fill'] })
                  .then((hits) => {
                    const id = hits[0]?.properties?.claimId;
                    if (mounted.current && typeof id === 'string') selectClaim(id);
                  })
                  .catch(() => undefined);
              }}
              onDidFailLoadingMap={() => {
                if (worldStyle) setStyleFailed(true);
                else setProviderMapFailed(true);
              }}
              onRegionWillChange={(event) => {
                if (event.nativeEvent.userInteraction) {
                  initialLocationHandled.current = true;
                  setFollowing(false);
                }
              }}
              onRegionIsChanging={({ nativeEvent }) => {
                if (visible) setZoom(Math.floor(nativeEvent.zoom * 2) / 2);
              }}
              onRegionDidChange={onRegionChanged}
            >
              <Camera
                ref={cameraRef}
                initialViewState={{
                  center,
                  zoom,
                  bearing,
                  pitch
                }}
              />
              {/*
              Event areas are drawn first, so an event frames the ground rather
              than covering up who holds it.
            */}
              <GeoJSONSource id="turf-events" data={liveEventFeatures}>
                <Layer
                  id="turf-events-fill"
                  type="fill"
                  paint={{ 'fill-color': tokens.zone.owned, 'fill-opacity': 0.08 }}
                />
                <Layer
                  id="turf-events-outline"
                  type="line"
                  paint={{
                    'line-color': tokens.zone.owned,
                    'line-width': 2,
                    'line-dasharray': [2, 2]
                  }}
                />
              </GeoJSONSource>

              <GeoJSONSource
                id="turf-claims"
                data={features}
                onPress={(event) => {
                  const id = event.nativeEvent.features[0]?.properties?.claimId;
                  if (typeof id !== 'string') return;
                  event.stopPropagation();
                  selectClaim(id);
                }}
              >
                {/*
                Held ground is translucent so the streets underneath stay
                readable — the point is knowing *where* the ground is, and a
                solid block hides the roads somebody has to run.
              */}
                <Layer
                  id="turf-claims-fill"
                  type="fill"
                  paint={{
                    'fill-color': zoneColourExpression(tokens.zone) as never,
                    'fill-opacity': [
                      'case',
                      ['==', ['get', 'claimId'], selected ?? ''],
                      0.5,
                      ['get', 'isSelf'],
                      0.36,
                      0.26
                    ]
                  }}
                />
                {day && (
                  // Lime is 1.14:1 on paper: the casing is what draws the edge.
                  <Layer
                    id="turf-claims-casing"
                    type="line"
                    paint={{
                      'line-color': world.map.casing,
                      'line-width': 4.5,
                      'line-opacity': 0.55
                    }}
                  />
                )}
                <Layer
                  id="turf-claims-outline"
                  type="line"
                  paint={{
                    'line-color': zoneColourExpression(tokens.zone) as never,
                    'line-width': 2.5,
                    'line-opacity': 0.9
                  }}
                />
                <PulsingLineLayer
                  id="turf-contested-pulse"
                  active={visible && hasPulse && !reduceMotion}
                  everyMs={1050}
                  fadeMs={900}
                  bright={0.95}
                  dim={0.25}
                  filter={['==', ['get', 'colour'], CONTESTED_COLOUR]}
                  paint={{
                    'line-color': tokens.zone.neutral,
                    'line-width': 5,
                    'line-blur': 2
                  }}
                />
              </GeoJSONSource>
              {spread && spreadClaim && spreadGround && (
                <ClaimSpread
                  key={spreadClaim.id}
                  ground={spreadGround.geometry}
                  centre={spreadClaim.centroid}
                  colour={spreadGround.properties.colour}
                  casing={day ? world.map.casing : undefined}
                  playing={spread.playing}
                  startsAt={spread.startsAt}
                />
              )}
              {showGrid && (
                <GeoJSONSource id="turf-held-grid" data={gridFeatures}>
                  <Layer
                    id="turf-held-grid-lines"
                    type="line"
                    paint={{
                      'line-color': zoneColourExpression(tokens.zone) as never,
                      'line-opacity': 0.26,
                      'line-width': 0.75
                    }}
                  />
                </GeoJSONSource>
              )}

              {bubbles.map((bubble) => (
                <Marker
                  key={bubble.key}
                  id={bubble.key}
                  lngLat={bubble.lngLat}
                  onPress={() => moveToArea(bubble.lngLat)}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={bubble.accessibilityLabel}
                    accessibilityHint="Zooms into this area"
                    onPress={() => moveToArea(bubble.lngLat)}
                    style={[
                      styles.bubble,
                      {
                        width: bubble.size,
                        height: bubble.size,
                        borderRadius: bubble.size / 2,
                        borderColor: bubble.includesSelf ? tokens.zone.owned : tokens.border.strong
                      }
                    ]}
                  >
                    <Text style={styles.bubbleText}>{bubble.label}</Text>
                  </Pressable>
                </Marker>
              ))}

              {markers.map((marker) => (
                <Marker
                  key={marker.claimId}
                  id={marker.claimId}
                  lngLat={[...marker.lngLat]}
                  onPress={() => selectClaim(marker.claimId)}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={[
                      marker.accessibilityLabel,
                      marker.crowned && 'Held for at least seven days.',
                      marker.defendedCount > 0 && `${marker.defendedCount} successful defenses.`,
                      marker.revenge && 'Revenge available. This rival took your turf.'
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onPress={() => selectClaim(marker.claimId)}
                    style={styles.pinAnchor}
                  >
                    {/*
                    TURFR has no uploaded profile photos — identity is a
                    cosmetic key — so a pin shows the crew mascot that key maps
                    to. Drawn locally, so no image host ever learns who is on
                    this map and the map issues no request of its own.
                  */}
                    {avatarIds?.has(marker.claimId) ? (
                      <View
                        style={[
                          styles.pin,
                          { borderColor: themedZoneColour(marker.colour, tokens.zone) }
                        ]}
                      >
                        <CrewAvatar character={crewForAvatar(marker.avatarKey)} size={34} />
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.ownerDot,
                          zoom < 13 && styles.cityDot,
                          { backgroundColor: themedZoneColour(marker.colour, tokens.zone) }
                        ]}
                      />
                    )}
                  </Pressable>
                </Marker>
              ))}
              {position && showPosition && (
                <Marker id="turf-player" lngLat={position.center}>
                  {zoom < 13 ? (
                    <View
                      accessible
                      accessibilityLabel="Your position"
                      style={styles.positionDot}
                    />
                  ) : (
                    <PlayerBeacon
                      bearing={position.bearing - bearing}
                      reduceMotion={reduceMotion}
                      styles={styles}
                    />
                  )}
                </Marker>
              )}
            </Map>
            {turfCover.covered && <MapLoadingCover colour={world.map.night} />}
          </>
        ) : (
          <View style={styles.fallback}>
            <Text style={styles.fallbackTitle}>The map isn't available</Text>
            <Text style={styles.body}>Your turf is still listed below.</Text>
          </View>
        )}

        <View style={styles.zoneBar} pointerEvents="box-none">
          <View style={styles.hudHeader} pointerEvents="box-none">
            <FloatingSurface corner={radius.pill} style={[styles.toolbar, styles.heading]}>
              {onBackToRun && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back to run map"
                  style={styles.control}
                  onPress={onBackToRun}
                >
                  <View style={{ transform: [{ rotate: '180deg' }] }}>
                    <NavigationIcon name="chevron" color={world.hud.tool} />
                  </View>
                </Pressable>
              )}
              <View
                style={[styles.mapTitle, onBackToRun && styles.controlDivider]}
                accessible
                accessibilityRole="header"
                accessibilityLabel={`Turf. ${status}`}
              >
                <Text style={styles.title}>Turf</Text>
                <Text style={styles.zoneCount} numberOfLines={1}>
                  {mapRead === 'failed'
                    ? 'Offline'
                    : mapRead === 'loading' && !zoneCount
                      ? 'Loading…'
                      : countLabel}
                </Text>
              </View>
            </FloatingSurface>
            <FloatingButton
              label="Open map details"
              state={{ expanded: mapInfoOpen }}
              onPress={() => setMapInfoOpen((open) => !open)}
            >
              <NavigationIcon name="info" color={world.hud.tool} />
            </FloatingButton>
          </View>
          {!clustered && providerUrl && !providerMapFailed && (
            <FloatingSurface corner={radius.pill}>
              <ScrollView
                horizontal
                accessibilityLabel="Territory filters"
                showsHorizontalScrollIndicator={false}
                style={styles.filterBar}
                contentContainerStyle={styles.filterRow}
              >
                {ZONE_FILTERS.map((entry) => {
                  const active = zoneFilter === entry.key;
                  return (
                    <Pressable
                      key={entry.key}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={entry.label}
                      onPress={() => {
                        setSelected(undefined);
                        setZoneFilter(entry.key);
                      }}
                      style={[styles.filterChip, active && styles.filterChipActive]}
                    >
                      {entry.colour ? (
                        <View
                          style={[
                            styles.filterDot,
                            { backgroundColor: themedZoneColour(entry.colour, tokens.zone) }
                          ]}
                        />
                      ) : null}
                      <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                        {entry.shortLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </FloatingSurface>
          )}
        </View>

        {renderPlan.kind === 'provider' && !mapInfoOpen && (
          // The native credit is off on this map; OpenStreetMap's licence still
          // needs one on screen (B144).
          <MapCredit
            credit={renderPlan.provider.attribution}
            bottom={dockOffset + (sheetOpen ? sheetHeight + space.md : 0) + space.sm}
          />
        )}
        {providerUrl && !mapInfoOpen && (
          // Thumb zone, just above whatever is open at the bottom.
          <View
            pointerEvents="box-none"
            style={[
              styles.mapButtons,
              { bottom: dockOffset + (sheetOpen ? sheetHeight + space.md : 0) }
            ]}
          >
            <FloatingButton
              label={tilted ? 'Show the map flat' : 'Show the map in 3D'}
              onPress={toggleTilt}
            >
              <Text allowFontScaling={false} style={styles.tiltLabel}>
                {tilted ? '2D' : '3D'}
              </Text>
            </FloatingButton>
            <FloatingButton
              label="Center on my location"
              state={{ selected: following }}
              onPress={() => void recenter()}
            >
              <NavigationIcon
                name="locate"
                color={following ? tokens.text.accent : world.hud.tool}
              />
            </FloatingButton>
          </View>
        )}

        {!mapInfoOpen && !sheetOpen && providerUrl && !providerMapFailed && (
          <View pointerEvents="box-none" style={[styles.mapActions, { bottom: dockOffset }]}>
            {mapRead === 'failed' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading turf"
                style={styles.mapAction}
                onPress={() => {
                  if (lastBounds.current) void loadViewport(lastBounds.current, mapDataTier(zoom));
                }}
              >
                <Text style={styles.helper}>
                  {zoneCount ? 'Showing what was last loaded.' : 'Couldn’t load turf.'}
                </Text>
                <Text style={styles.hudLabel}>Retry</Text>
              </Pressable>
            ) : mapRead === 'ready' && !zoneCount ? (
              <Pressable
                accessibilityRole="button"
                style={styles.mapAction}
                onPress={() =>
                  moveToArea(
                    center,
                    zoom > TURF_OVERVIEW_ZOOM + 0.5 ? TURF_OVERVIEW_ZOOM : Math.max(2, zoom - 3)
                  )
                }
              >
                <Text style={styles.helper}>No turf here yet.</Text>
                <Text style={styles.hudLabel}>Zoom out</Text>
              </Pressable>
            ) : clustered && onlyBubble ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${onlyBubble.accessibilityLabel} Zoom into this area.`}
                onPress={() => moveToArea(onlyBubble.lngLat)}
                style={styles.mapAction}
              >
                <NavigationIcon name="map" size={18} color={world.hud.tool} />
                <Text style={styles.hudLabel}>Show turf here</Text>
              </Pressable>
            ) : clustered ? (
              <View style={styles.mapAction}>
                <Text style={styles.helper}>
                  {bubbles.length ? 'Tap a runner count to see the turf.' : TIER_HINT[tier]}
                </Text>
              </View>
            ) : mapRead === 'ready' && !shownCount ? (
              <Pressable
                accessibilityRole="button"
                style={styles.mapAction}
                onPress={() => setZoneFilter('all')}
              >
                <Text style={styles.helper}>{status}</Text>
                <Text style={styles.hudLabel}>Show all</Text>
              </Pressable>
            ) : truncated || (ghostHint && onGhostRace) ? (
              <View style={styles.mapAction} accessibilityLiveRegion="polite">
                <Text style={styles.helper}>
                  {truncated ? TRUNCATED_NOTE : ghostRaceHint(claims, summary?.ghostRacesLeft)}
                </Text>
              </View>
            ) : zoom > TURF_OVERVIEW_ZOOM + 0.5 || tilted ? (
              <Pressable
                accessibilityRole="button"
                style={styles.mapAction}
                onPress={() => moveToArea(center)}
              >
                <NavigationIcon name="map" size={18} color={world.hud.tool} />
                <Text style={styles.hudLabel}>City view</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>

      {mapInfoOpen ? (
        <View style={[styles.sheet, styles.infoSheet, { bottom: dockOffset }]}>
          <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
            <View style={styles.cardHeader}>
              <Text accessibilityRole="header" style={styles.title}>
                Map details
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close map details"
                onPress={() => setMapInfoOpen(false)}
                style={styles.smallButton}
              >
                <NavigationIcon name="close" color={world.hud.tool} size={20} />
              </Pressable>
            </View>
            <View style={styles.cardHeader}>
              <Pressable
                style={styles.playerPill}
                disabled={!onOpenProfile}
                accessibilityRole={onOpenProfile ? 'button' : 'text'}
                accessibilityLabel={playerName}
                onPress={onOpenProfile}
              >
                <View style={styles.avatarRing}>
                  <CrewAvatar character={crewForAvatar(avatarKey ?? INITIALS_AVATAR)} size={35} />
                </View>
                <Text numberOfLines={1} style={[styles.hudLabel, styles.playerCopy]}>
                  {playerName}
                </Text>
              </Pressable>
              <ProgressionBadge summary={hudProgression} turf hud={world.hud} />
            </View>
            <Text style={styles.body}>{status}</Text>
            <Text style={styles.helper}>{summaryLine(summary)}</Text>
            <Text style={styles.helper}>Season resets in {seasonDaysLeft(new Date())} days.</Text>
            {renderPlan.kind === 'provider' && (
              <Text style={styles.helper}>Map: {renderPlan.provider.attribution}</Text>
            )}
            {onOpenStory ? (
              <Pressable
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                onPress={() => {
                  setMapInfoOpen(false);
                  onOpenStory();
                }}
              >
                <Text style={styles.link}>How Turf works</Text>
              </Pressable>
            ) : null}
            <View
              accessible
              accessibilityLabel={`Map colours: ${TURF_LEGEND.map((entry) => entry.label).join(', ')}`}
              style={styles.legend}
            >
              {TURF_LEGEND.map((entry) => (
                <View key={entry.label} style={styles.legendItem}>
                  <View
                    style={[
                      styles.legendSwatch,
                      { backgroundColor: themedZoneColour(entry.colour, tokens.zone) }
                    ]}
                  />
                  <Text style={styles.helper}>{entry.label}</Text>
                </View>
              ))}
            </View>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: buildings }}
              accessibilityLabel="3D buildings"
              onPress={() => setMapBuildings(!buildings)}
              style={[styles.cardHeader, styles.buildingSetting]}
            >
              <Text style={styles.body}>3D buildings</Text>
              <Text style={styles.hudLabel}>{buildings ? 'On' : 'Off'}</Text>
            </Pressable>
            {!clustered ? (
              <>
                <Text accessibilityRole="header" style={styles.subtitle}>
                  Within reach
                </Text>
                {notEnoughRuns ? (
                  <Text style={styles.helper}>More runs needed for local suggestions.</Text>
                ) : !recommendations && viewport && !dashboardPreviewEnabled ? (
                  <Text style={styles.helper}>Finding nearby territories…</Text>
                ) : !recommendations?.length ? (
                  <Text style={styles.helper}>
                    No suggestions nearby. Move the map to try another area.
                  </Text>
                ) : (
                  <>
                    {recommendations.map((recommendation) => (
                      <Pressable
                        key={recommendation.claim.id}
                        style={styles.recommendationRow}
                        accessibilityRole="button"
                        accessibilityLabel={`Show ${recommendation.claim.owner.displayName}'s territory. ${recommendation.reason}`}
                        onPress={() => selectClaim(recommendation.claim.id)}
                      >
                        <Text style={styles.body}>{recommendationLine(recommendation)}</Text>
                        <Text style={styles.helper}>
                          {efficiencyLabel(recommendation.efficiency)}
                        </Text>
                      </Pressable>
                    ))}
                    {/*
                  The estimate never appears without this: it is a guess from
                  somebody's own recent runs, and it does not know the road.
                */}
                    <Text style={styles.helper}>{recommendationNote}</Text>
                  </>
                )}
              </>
            ) : null}

            {live.length > 0 ? (
              <>
                <Text accessibilityRole="header" style={styles.subtitle}>
                  Events
                </Text>
                {live.map((event) => (
                  <View
                    key={event.id}
                    accessible
                    accessibilityLabel={`${eventLine(event, new Date())}. ${event.reward}.`}
                  >
                    <Text style={styles.body}>{eventLine(event, new Date())}</Text>
                    <Text
                      style={styles.helper}
                    >{`${event.description} Reward: ${event.reward}.`}</Text>
                  </View>
                ))}
              </>
            ) : null}

            {boardRows.length > 0 ? (
              <>
                <Text accessibilityRole="header" style={styles.subtitle}>
                  Most ground held
                </Text>
                {boardRows.map((row) => (
                  <View
                    accessible
                    accessibilityLabel={row.accessibilityLabel}
                    key={row.key}
                    style={[styles.row, row.isSelf && styles.rowSelf]}
                  >
                    <Text style={styles.rank}>{row.rankLabel}</Text>
                    <Text style={styles.body}>{row.name}</Text>
                    <Text style={styles.helper}>{row.detail}</Text>
                  </View>
                ))}
                {board ? <Text style={styles.helper}>{board.note}</Text> : null}
              </>
            ) : null}

            <Text accessibilityRole="header" style={styles.subtitle}>
              Recent takeovers
            </Text>
            {feed.length === 0 ? (
              <Text style={styles.helper}>No turf lost yet.</Text>
            ) : (
              feed.map((item) => (
                <Text key={item.id} style={styles.feedLine}>
                  {takeoverLine(item)}
                </Text>
              ))
            )}

            {/*
          Said under the map, not behind a link: this is the one surface that
          shows real people's names against real streets.
        */}
            {mapNote ? <Text style={styles.helper}>{mapNote}</Text> : null}
          </ScrollView>
        </View>
      ) : sheetOpen ? (
        <View
          onLayout={(event) => setSheetHeight(event.nativeEvent.layout.height)}
          style={[styles.sheet, { bottom: dockOffset }]}
        >
          <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
            {notice && !celebration ? (
              <View style={styles.cardHeader}>
                <Text style={[styles.notice, styles.playerCopy]} accessibilityLiveRegion="polite">
                  {notice}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss map notice"
                  onPress={() => setNotice('')}
                  style={styles.smallButton}
                >
                  <NavigationIcon name="close" color={world.hud.tool} />
                </Pressable>
              </View>
            ) : null}

            {celebration ? (
              // Opens from the middle, once per claim (tip 5).
              <MaskReveal from="center">
                <View
                  accessible
                  accessibilityLabel={celebration.accessibilityLabel}
                  accessibilityLiveRegion="polite"
                  style={styles.celebration}
                >
                  <Text style={styles.celebrationHeadline}>{celebration.headline}</Text>
                  {celebration.areaSqm === undefined ? null : (
                    <CountUp
                      value={celebration.areaSqm}
                      format={formatArea}
                      durationMs={SPREAD_MS}
                      style={styles.celebrationArea}
                    />
                  )}
                  {celebration.detail ? (
                    <Text style={styles.celebrationDetail}>{celebration.detail}</Text>
                  ) : null}
                  {privacyPrompt ? (
                    <Text style={styles.celebrationDetail}>{FIRST_CLAIM_PRIVACY_PROMPT}</Text>
                  ) : null}
                  <Pressable
                    hitSlop={TEXT_TAP_SLOP}
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss capture result"
                    onPress={() => {
                      setCelebration(undefined);
                      setPrivacyPrompt(false);
                      setNotice('');
                    }}
                  >
                    <Text style={styles.link}>Done</Text>
                  </Pressable>
                </View>
              </MaskReveal>
            ) : null}

            {chosen ? (
              <View style={styles.card}>
                <TurfHolder
                  claim={chosen}
                  onOpenRunner={
                    onOpenRunner &&
                    ((runner) =>
                      onOpenRunner({
                        ...runner,
                        // The map stops naming them once it's read again.
                        onBlocked: () => {
                          if (lastBounds.current)
                            void loadClaims(lastBounds.current, viewportTier.current === 'grid');
                        }
                      }))
                  }
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close claim details"
                    onPress={() => setSelected(undefined)}
                    style={styles.smallButton}
                  >
                    <NavigationIcon name="close" color={world.hud.tool} size={20} />
                  </Pressable>
                </TurfHolder>
                <TurfStats
                  items={[
                    { label: 'Turf points', value: formatTurfPoints(chosen.areaSqm) },
                    ...(targetPace
                      ? [
                          {
                            label: chosen.owner.isSelf ? 'Your pace' : 'Target pace',
                            value: targetPace
                          }
                        ]
                      : []),
                    {
                      label: chosen.captureCount === 1 ? 'Capture' : 'Captures',
                      value: String(chosen.captureCount)
                    }
                  ]}
                />
                {chosenMarker?.crowned && (
                  <Text style={styles.helper}>Held for at least seven days.</Text>
                )}
                {!!chosenMarker?.defendedCount && (
                  <Text style={styles.helper}>
                    {chosenMarker.defendedCount} successful{' '}
                    {chosenMarker.defendedCount === 1 ? 'defense' : 'defenses'}
                  </Text>
                )}
                {chosenMarker?.revenge && (
                  <Text style={styles.helper}>Revenge available. This rival took your turf.</Text>
                )}
                {chosen.owner.isSelf && (
                  <Text style={styles.helper}>A faster loop can take your turf.</Text>
                )}
                {ghost?.kind === 'rate_limited' && <Text style={styles.helper}>{ghost.note}</Text>}
                <View style={styles.cardActions}>
                  {ghost?.kind === 'available' && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={ghost.label}
                      onPress={() => setGhostClaimId(chosen.id)}
                      style={[styles.primary, styles.ghostAction]}
                    >
                      <Text style={styles.ghostActionText}>Ghost Race</Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="View history"
                    onPress={() => {
                      setMapInfoOpen(false);
                      setShowDetail(true);
                    }}
                    style={({ pressed }) => [
                      styles.primary,
                      styles.historyButton,
                      pressed && styles.historyPressed
                    ]}
                  >
                    <Text style={styles.primaryText}>View history</Text>
                    <NavigationIcon name="chevron" size={18} color={tokens.text.onAccent} />
                  </Pressable>
                </View>
              </View>
            ) : null}

            {claimableRunId && claimableRunId === requestedRunId ? (
              <View style={styles.claimPreview}>
                {claimRoute?.id === claimableRunId && claimRoute.path ? (
                  <Svg width={64} height={64} viewBox="0 0 80 80" accessible={false}>
                    <Path
                      d={claimRoute.path}
                      fill="none"
                      stroke={world.hud.tool}
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                ) : null}
                <View style={styles.claimPreviewCopy}>
                  <Text style={styles.hudLabel}>Your loop</Text>
                  <Text style={styles.helper}>
                    {claimRoute?.id !== claimableRunId
                      ? 'Loading your route…'
                      : claimRoute.path
                        ? 'Preview with privacy settings applied.'
                        : 'A route preview is unavailable.'}
                  </Text>
                </View>
              </View>
            ) : null}
            {claimableRunId && (requestedRunId || (summary?.claimCount ?? 0) === 0) ? (
              <Text style={styles.helper}>{CLAIM_PUBLISHES_NOTICE}</Text>
            ) : null}
            {claimableRunId ? (
              <GoButton
                icon="flag"
                label={
                  claiming
                    ? 'Claiming…'
                    : requestedRunId
                      ? 'Claim ground from this run'
                      : 'Claim ground from your last run'
                }
                accessibilityLabel={
                  requestedRunId ? 'Claim ground from this run' : 'Claim ground from your last run'
                }
                disabled={claiming}
                onPress={() =>
                  void (async () => {
                    setClaiming(true);
                    try {
                      const result = await api.claimTerritory(claimableRunId);
                      if (!mounted.current) return;
                      setNotice(result.message);
                      // A run claims once (B4), not at all once its season has
                      // ended (B32), and never if its loop can't (too small, not
                      // closed…): then there is nothing more to offer.
                      const settled = settledClaimFor(result);
                      if (settled) {
                        rememberSettledClaim(claimableRunId, settled);
                        setClaimableRunId(undefined);
                      }
                      if (result.claimed) {
                        // Ignore pre-claim reads that finish while the summary refreshes.
                        viewportRequest.current += 1;
                        claimCoverage.current = undefined;
                        haptic('confirm');
                        onClaimed?.();
                        setIntelRevision((revision) => revision + 1);
                        setCelebration(captureCelebration(result.claim, result.takenOverCount));
                        if (result.claim) showSpread(result.claim);
                        // Said once, the moment it becomes true, rather than
                        // inferred from where somebody lives.
                        if (result.isFirstClaim) setPrivacyPrompt(true);
                        await loadMine();
                        // The tier of the view now on screen, which may have
                        // crossed the grid line while the claim was in flight.
                        if (mounted.current && lastBounds.current && viewportTier.current)
                          await loadViewport(lastBounds.current, viewportTier.current);
                      }
                    } catch (error) {
                      if (mounted.current) setNotice(claimFailureNotice(error));
                    } finally {
                      if (mounted.current) setClaiming(false);
                    }
                  })()
                }
              />
            ) : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

function PlayerBeacon({
  bearing,
  reduceMotion,
  styles
}: {
  bearing: number;
  reduceMotion: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) return;
    pulse.setValue(0);
    const animation = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1800,
        useNativeDriver: true,
        isInteraction: false
      })
    );
    animation.start();
    return () => animation.stop();
  }, [pulse, reduceMotion]);

  return (
    <View style={styles.playerBeacon} accessible accessibilityLabel="Your position">
      <Animated.View
        style={[
          styles.radar,
          !reduceMotion && {
            opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
            transform: [
              { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }
            ]
          }
        ]}
      />
      <View style={styles.playerCore}>
        <Text style={[styles.playerArrow, { transform: [{ rotate: `${bearing}deg` }] }]}>▲</Text>
      </View>
    </View>
  );
}

const createStyles = (tokens: ReturnType<typeof useAppTheme>['tokens'], world: GameWorldPalette) =>
  StyleSheet.create({
    root: { backgroundColor: tokens.background.canvas, flex: 1 },
    detailFrame: { paddingHorizontal: space.lg, paddingTop: space.md },
    legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: 6 },
    legendItem: { alignItems: 'center', flexDirection: 'row', gap: 6 },
    legendSwatch: { borderRadius: 3, height: 12, width: 12 },
    mapWrap: { backgroundColor: tokens.background.surfaceInset, flex: 1 },
    /** The night ground the dark style opens on, so the wait doesn't flash light. */
    mapPending: { backgroundColor: world.map.night },
    fallback: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 24 },
    fallbackTitle: {
      color: tokens.text.primary,
      fontSize: 17,
      fontWeight: '700',
      marginBottom: 6,
      textAlign: 'center'
    },
    pin: {
      alignItems: 'center',
      backgroundColor: tokens.background.surface,
      borderRadius: 20,
      borderWidth: 3,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    pinAnchor: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44 },
    ownerDot: {
      borderColor: world.map.casing,
      borderRadius: 7,
      borderWidth: 2,
      height: 14,
      width: 14
    },
    cityDot: { width: 9, height: 9, borderWidth: 1.5 },
    positionDot: {
      backgroundColor: world.player.arrow,
      borderColor: world.player.core,
      borderRadius: 9,
      borderWidth: 3,
      height: 18,
      width: 18
    },
    bubble: {
      alignItems: 'center',
      backgroundColor: tokens.background.surface,
      borderWidth: 3,
      justifyContent: 'center'
    },
    bubbleText: { color: tokens.text.primary, fontSize: 14, fontWeight: '700' },
    celebration: {
      backgroundColor: tokens.background.surfaceInset,
      borderColor: tokens.zone.owned,
      borderRadius: radius.sheet,
      borderWidth: 2,
      gap: space.xs,
      padding: 14
    },
    row: {
      alignItems: 'center',
      borderTopColor: tokens.border.subtle,
      borderTopWidth: 1,
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 6
    },
    rowSelf: { backgroundColor: tokens.background.surfaceInset },
    rank: { color: tokens.text.primary, fontSize: 14, fontWeight: '700', minWidth: 34 },
    celebrationHeadline: { color: tokens.text.primary, fontSize: 17, fontWeight: '700' },
    celebrationArea: { color: tokens.text.primary, fontSize: 24, fontWeight: '700' },
    celebrationDetail: { color: tokens.text.primary, fontSize: 14, lineHeight: 20 },
    heading: { flexShrink: 1, paddingVertical: space.xxs },
    mapTitle: { flexShrink: 1, paddingHorizontal: space.md, minWidth: 90 },
    zoneCount: {
      color: world.hud.detail,
      fontSize: 12,
      fontWeight: '500',
      fontVariant: ['tabular-nums']
    },
    toolbar: { alignItems: 'center', flexDirection: 'row' },
    hudHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: space.md
    },
    playerPill: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 1,
      gap: space.sm,
      paddingVertical: 7,
      paddingHorizontal: 9,
      backgroundColor: world.hud.glass,
      borderColor: world.hud.edgeSoft,
      borderWidth: 1,
      borderRadius: 22
    },
    playerCopy: { flexShrink: 1 },
    avatarRing: {
      alignItems: 'center',
      justifyContent: 'center',
      width: 39,
      height: 39,
      borderRadius: 20,
      borderWidth: 2,
      borderColor: world.hud.progress,
      backgroundColor: world.hud.avatar
    },
    buildingSetting: {
      minHeight: 48,
      borderTopColor: world.hud.edge,
      borderTopWidth: 1,
      borderBottomColor: world.hud.edge,
      borderBottomWidth: 1
    },
    claimPreview: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    claimPreviewCopy: { flex: 1 },
    hudLabel: { color: world.hud.text, fontSize: 14, fontWeight: '700' },
    toolText: { color: world.hud.tool, fontSize: 20, fontWeight: '700' },
    controlDivider: { borderLeftColor: world.hud.edgeSoft, borderLeftWidth: 1 },
    tiltLabel: { color: world.hud.tool, fontSize: 15, fontWeight: '700' },
    playerBeacon: { alignItems: 'center', height: 72, justifyContent: 'center', width: 72 },
    radar: {
      ...StyleSheet.absoluteFill,
      backgroundColor: world.player.radar,
      borderColor: world.player.radarRing,
      borderRadius: 36,
      borderWidth: 2
    },
    playerCore: {
      alignItems: 'center',
      backgroundColor: world.player.core,
      borderColor: world.player.coreRing,
      borderRadius: radius.sheet,
      borderWidth: 2,
      height: 32,
      justifyContent: 'center',
      width: 32
    },
    playerArrow: { color: world.player.arrow, fontSize: 17, fontWeight: '700' },
    /** Map controls and zone chips, floated over the top of the map. */
    zoneBar: { gap: 10, left: 12, position: 'absolute', right: 12, top: 12 },
    filterBar: { borderRadius: radius.pill },
    mapButtons: { gap: space.sm, position: 'absolute', right: 12 },
    filterRow: { flexGrow: 1, gap: space.xxs, padding: space.xs },
    filterChip: {
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      borderRadius: radius.pill,
      justifyContent: 'center',
      minHeight: 40,
      paddingHorizontal: space.sm
    },
    filterChipActive: { backgroundColor: tokens.action.primary },
    filterDot: {
      borderRadius: 5,
      height: 10,
      width: 10,
      borderWidth: 1,
      borderColor: world.map.casing
    },
    filterChipText: { color: world.hud.text, fontSize: 13, fontWeight: '600' },
    filterChipTextActive: { color: tokens.text.onAccent },
    control: {
      alignItems: 'center',
      height: 44,
      justifyContent: 'center',
      width: 44
    },
    mapActions: {
      position: 'absolute',
      left: 12,
      // Clear of the buttons at the right edge.
      right: 12 + 48 + space.sm,
      alignItems: 'center'
    },
    mapAction: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: world.hud.sheet,
      borderColor: world.hud.edgeSoft,
      borderWidth: 1,
      borderRadius: radius.sheet,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      gap: space.sm,
      minHeight: 48
    },
    // Solid on both phones: glass is for controls, not for words (ADR-0025).
    sheet: {
      backgroundColor: tokens.background.surfaceRaised,
      borderRadius: 22,
      position: 'absolute',
      left: 12,
      right: 12,
      maxHeight: '44%'
    },
    infoSheet: { maxHeight: '56%' },
    sheetScroll: { flexGrow: 0 },
    sheetContent: { gap: space.sm, padding: space.md },
    title: { color: world.hud.text, fontSize: 20, fontWeight: '700' },
    subtitle: { color: world.hud.text, fontSize: 15, fontWeight: '700', marginTop: space.sm },
    body: { color: world.hud.text, fontSize: 14, lineHeight: 20 },
    helper: { color: world.hud.textSoft, fontSize: 13, lineHeight: 18 },
    /** Stacked rows get a real 48 dp height, not hitSlop, so they can't steal each other's taps. */
    recommendationRow: { justifyContent: 'center', minHeight: 48, paddingVertical: space.xs },
    notice: { color: world.hud.textSoft, fontSize: 13, lineHeight: 18 },
    feedLine: { color: world.hud.textSoft, fontSize: 14, lineHeight: 20 },
    link: { color: world.hud.textSoft, fontSize: 13, fontWeight: '700', marginTop: 6 },
    card: {
      gap: space.xs,
      padding: space.xxs
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: space.sm
    },
    cardActions: { flexDirection: 'row', gap: space.sm, marginTop: 5 },
    smallButton: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
    ghostAction: { flex: 1, backgroundColor: world.action.ghost },
    ghostActionText: { color: world.action.ghostText, fontSize: 15, fontWeight: '700' },
    historyButton: {
      flex: 1,
      flexDirection: 'row',
      gap: space.xs,
      borderRadius: radius.control,
      paddingHorizontal: space.sm
    },
    historyPressed: { backgroundColor: tokens.action.primaryPressed },
    primary: {
      alignItems: 'center',
      backgroundColor: tokens.action.primary,
      borderRadius: radius.sheet,
      justifyContent: 'center',
      minHeight: 48,
      marginTop: space.xs
    },
    primaryText: { color: tokens.text.onAccent, fontSize: 15, fontWeight: '700' }
  });
