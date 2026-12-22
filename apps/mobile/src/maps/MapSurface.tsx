import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { radius, space } from '@runsphere/ui';
import {
  Camera,
  Map,
  type CameraRef,
  type LngLat,
  type StyleSpecification,
  type ViewStateChangeEvent
} from '@maplibre/maplibre-react-native';
import { AppState, StyleSheet, View, type AppStateStatus } from 'react-native';
import { Pressable } from '../components/Pressable';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { LocalGeoJsonLayers, type LocalGeoJsonLayer } from './LocalGeoJsonLayers';
import { mapProductCopy, resolveMapRenderPlan } from './map-config';
import { gameWorldFor } from '../theme/game-world';
import { MapLoadingCover, useMapLoadingCover } from './MapLoadingCover';
import { useMapBuildings } from './map-preferences';
import {
  cachedTurfWorldStyle,
  hasTurfWorldStyle,
  loadTurfWorldStyle
} from './turf-world-style-cache';
import {
  adjustMapZoom,
  applyNativeCameraState,
  assertAttributionFontSize,
  cameraView,
  attributionFontSize,
  initialMapCameraState,
  recenterMap,
  resetCompass,
  startingView,
  startFollowing,
  toggleTilt,
  FOLLOW_ZOOM,
  transitionMapLifecycle,
  type MapCameraState,
  type MapLifecycleState
} from './map-model';

export interface MapSurfaceProps {
  readonly localLayers?: readonly LocalGeoJsonLayer[];
  /** A host-generated request result. Each id is applied once and never triggers a permission request. */
  readonly recenterRequest?: { readonly id: number; readonly coordinate: LngLat };
  /** Enables recenter when the host can handle a request; it may remain enabled before a coordinate exists. */
  readonly recenterEnabled?: boolean;
  /** An intentional product camera center. Omit it to use a neutral world view, never [0, 0]. */
  readonly initialCenter?: LngLat;
  /** A private host-held center used only to move the native camera while following. */
  readonly liveCenter?: LngLat;
  /** Starts or restores camera follow after a usable local fix. */
  readonly initialFollow?: boolean;
  /** A live Turf run needs room for the next few blocks around the trail. */
  readonly initialFollowZoom?: number;
  /** Settled bounds stay local to the host. Never attach them to provider requests. */
  readonly onViewportChange?: (bounds: ViewStateChangeEvent['bounds'], zoom: number) => void;
  readonly controlOverlay?: ReactNode;
  /** Called when a native gesture exits follow; no coordinates are reported. */
  readonly onEnterFreePan?: () => void;
  readonly onRequestRecenter?: () => void;
  /** Lets a host surface independently observed offline/style/tile failures. */
  readonly fallbackState?: Extract<MapLifecycleState, 'offline' | 'style-error' | 'tile-error'>;
  readonly accessibilityLabel: string;
  /** Keep attribution visible for non-full-screen product map embeds. */
  readonly showAttribution?: boolean;
  /**
   * Fit the camera to these `[west, south, east, north]` bounds once the style
   * has loaded (M9 9.18). `duration: 0` jumps, for reduce motion.
   */
  readonly fitBounds?: {
    readonly bounds: [number, number, number, number];
    readonly padding: number;
    readonly duration: number;
  };
  /** Called once the map style has loaded and layers can draw. */
  readonly onStyleReady?: () => void;
  /** Hide the zoom and recenter buttons, for a map that only shows a route. */
  readonly showControls?: boolean;
  /** Run panels own the display height. Keep only the thumb-reachable locate button. */
  readonly compactControls?: boolean;
  /** Pull back slightly to keep the start in sight when the runner approaches it. */
  readonly approachingStart?: boolean;
  /** Map children drawn over the local layers, such as a quest's numbered stop markers. */
  readonly children?: ReactNode;
  /**
   * Draw the app's game-world basemap (the Turf map's look, day or night with
   * the app theme, ADR-0017) instead of the provider's own style. Falls back to the provider style if it can't load.
   * On by default: a plain white street map on a run or a run's detail read as
   * a different app from the Turf map it sits beside.
   */
  readonly world?: boolean;
  /**
   * Offer the tilted 3D street view with a 3D/2D button, starting tilted once
   * the map follows you. On for the live run map; maps that frame a finished
   * route stay flat, where a tilt would crop it.
   */
  readonly tilt?: boolean;
}

/**
 * A privacy-safe base primitive. It does not request location, issue product
 * network requests, or place local GeoJSON in provider traffic.
 */
export function MapSurface({
  localLayers = [],
  recenterRequest,
  recenterEnabled,
  initialCenter,
  liveCenter,
  initialFollow = false,
  initialFollowZoom = FOLLOW_ZOOM,
  onViewportChange,
  controlOverlay,
  onEnterFreePan,
  onRequestRecenter,
  fallbackState,
  accessibilityLabel,
  showAttribution = true,
  fitBounds,
  onStyleReady,
  showControls = true,
  compactControls = false,
  approachingStart = false,
  children,
  world = true,
  tilt = initialFollow
}: MapSurfaceProps) {
  const { tokens, reduceMotion, colorScheme } = useAppTheme();
  const buildings = useMapBuildings();
  const providerConfig = useMemo(() => resolveMapRenderPlan(), []);
  const [lifecycle, setLifecycle] = useState<MapLifecycleState>(
    fallbackState ?? (providerConfig.kind === 'provider' ? 'loading' : 'fallback')
  );
  const [camera, setCamera] = useState<MapCameraState>(initialMapCameraState);
  const cameraMode = useRef(initialMapCameraState.mode);
  const [mapInstance, setMapInstance] = useState(0);
  const cameraRef = useRef<CameraRef>(null);
  const appliedRecenterRequest = useRef<number | undefined>(undefined);
  const providerUrl = providerConfig.kind === 'provider' ? providerConfig.provider.styleUrl : '';
  // The style comes from the session cache shared with the Turf map: one
  // download, then a day or night variant per theme and 3D setting.
  const [styleFailed, setStyleFailed] = useState(!world || !providerUrl);
  const [styleLoads, setStyleLoads] = useState(0);
  useEffect(() => {
    if (!world || !providerUrl) {
      setStyleFailed(true);
      return;
    }
    if (hasTurfWorldStyle(providerUrl)) return;
    let current = true;
    void loadTurfWorldStyle(providerUrl, { scheme: colorScheme, buildings }).then((style) => {
      if (!current) return;
      if (style) setStyleLoads((count) => count + 1);
      else setStyleFailed(true);
    });
    return () => {
      current = false;
    };
    // Only the first download matters; variants are built from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerUrl, world]);
  // `undefined` while the style loads, `null` once it failed (use the provider's).
  const worldStyle = useMemo<StyleSpecification | null | undefined>(
    () =>
      styleFailed ? null : cachedTurfWorldStyle(providerUrl, { scheme: colorScheme, buildings }),
    // styleLoads: re-read the cache once the download has landed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buildings, colorScheme, providerUrl, styleFailed, styleLoads]
  );
  const hasStartedFollowing = useRef(false);

  useEffect(() => {
    if (fallbackState) setLifecycle(fallbackState);
    else if (providerConfig.kind === 'provider') setLifecycle('loading');
  }, [fallbackState, providerConfig.kind]);

  useEffect(() => {
    const onAppStateChange = (nextState: AppStateStatus) => {
      setLifecycle((current) =>
        transitionMapLifecycle(current, nextState === 'active' ? 'foreground' : 'background')
      );
      if (nextState === 'active') setMapInstance((current) => current + 1);
    };
    const subscription = AppState.addEventListener('change', onAppStateChange);
    return () => subscription.remove();
  }, []);

  const isProviderMap =
    providerConfig.kind === 'provider' && lifecycle === 'ready' && !fallbackState;
  const isLoadingProvider =
    providerConfig.kind === 'provider' && lifecycle === 'loading' && !fallbackState;
  const showMap = isProviderMap || isLoadingProvider;

  const moveCamera = (update: (current: MapCameraState) => MapCameraState, center?: LngLat) => {
    setCamera((current) => {
      const next = update(current);
      if (center) {
        if (reduceMotion) cameraRef.current?.jumpTo({ center, ...cameraView(next) });
        else cameraRef.current?.easeTo({ center, ...cameraView(next), duration: 250 });
      } else if (reduceMotion) cameraRef.current?.setStop({ ...cameraView(next), duration: 0 });
      // Tilting is the one move worth seeing: the street rises out of the map.
      else
        cameraRef.current?.setStop({
          ...cameraView(next),
          duration: next.pitch !== current.pitch ? 650 : 0
        });
      return next;
    });
  };

  const onRegionChanged = (event: { nativeEvent: ViewStateChangeEvent }) => {
    const { zoom, bearing, pitch, userInteraction } = event.nativeEvent;
    if (event.nativeEvent.bounds) onViewportChange?.(event.nativeEvent.bounds, zoom);
    if (userInteraction && cameraMode.current !== 'free-pan') {
      cameraMode.current = 'free-pan';
      onEnterFreePan?.();
    }
    // While following, every move is this component's own, so `camera` already
    // holds where the map is going. Storing the report would ease the map
    // again, which reports again: near a loop's start, one zoom level further
    // out each time round.
    if (cameraMode.current === 'follow') return;
    setCamera((current) => {
      const next = applyNativeCameraState(current, { zoom, bearing, pitch }, userInteraction);
      cameraMode.current = next.mode;
      return next;
    });
  };

  const retry = () => {
    if (providerConfig.kind !== 'provider' || fallbackState) return;
    setLifecycle((current) => transitionMapLifecycle(current, 'retry'));
    setMapInstance((current) => current + 1);
  };
  const resetNorth = () => moveCamera(resetCompass);
  const flipTilt = () => moveCamera(toggleTilt);
  const zoom = (amount: number) => moveCamera((current) => adjustMapZoom(current, amount));
  const recenter = () => onRequestRecenter?.();

  // A host may obtain a foreground coordinate only after an explicit recenter press.
  // Apply its uniquely identified result once; theme changes (including reduced motion) never replay it.
  useEffect(() => {
    if (!recenterRequest || appliedRecenterRequest.current === recenterRequest.id) return;
    appliedRecenterRequest.current = recenterRequest.id;
    cameraMode.current = 'follow';
    setCamera((current) => {
      const next = recenterMap(current);
      if (reduceMotion)
        cameraRef.current?.jumpTo({ center: recenterRequest.coordinate, ...cameraView(next) });
      else
        cameraRef.current?.easeTo({
          center: recenterRequest.coordinate,
          ...cameraView(next),
          duration: 250
        });
      return next;
    });
  }, [recenterRequest, reduceMotion]);

  // Start following separately from native camera work. Ref updates and native calls must not
  // run inside a state updater because StrictMode may invoke that updater more than once.
  useEffect(() => {
    if (!liveCenter || !initialFollow || hasStartedFollowing.current) return;
    hasStartedFollowing.current = true;
    cameraMode.current = 'follow';
    // Tilted only with 3D buildings on: a tilted flat map loads more tiles
    // towards the horizon and shows nothing standing up.
    setCamera((current) => startFollowing(current, tilt && buildings, initialFollowZoom));
  }, [buildings, initialFollow, initialFollowZoom, liveCenter, tilt]);

  // Local live centers never enter provider configuration. They only update the native
  // camera while this renderer is already in follow mode.
  // Re-runs when the map finishes loading too: a fix that arrives while the
  // style is still loading has no camera to move yet.
  useEffect(() => {
    if (!liveCenter || camera.mode !== 'follow' || !isProviderMap) return;
    const view = { center: liveCenter, ...cameraView(camera) };
    if (approachingStart) view.zoom = Math.max(1, view.zoom - 1);
    if (reduceMotion) cameraRef.current?.jumpTo(view);
    else cameraRef.current?.easeTo({ ...view, duration: 250 });
  }, [camera, liveCenter, reduceMotion, isProviderMap, mapInstance, approachingStart]);

  const fallbackMessage =
    fallbackState === 'offline' || lifecycle === 'offline'
      ? mapProductCopy('offline')
      : mapProductCopy('unavailable');
  const startView = startingView(initialCenter, liveCenter);
  // A map that follows you opens at street level wherever it starts.
  const initialViewState =
    initialFollow && (initialCenter ?? liveCenter)
      ? // The camera's own tilt, so a remount (back from the lock screen, a
        // theme change) keeps the 2D or 3D the runner chose. Following then
        // eases the street up into 3D once it starts.
        { ...startView, zoom: initialFollowZoom, pitch: camera.pitch }
      : startView;
  const mapKey = `${mapInstance}-${worldStyle ? `world-${colorScheme}-${buildings ? '3d' : 'flat'}` : 'provider'}`;
  const cover = useMapLoadingCover(mapKey);
  const groundColour = world ? gameWorldFor(colorScheme).map.night : tokens.background.surfaceInset;

  return (
    <View
      style={[
        styles.root,
        (compactControls || !showControls) && { minHeight: 0 },
        { backgroundColor: groundColour }
      ]}
    >
      {showMap && providerConfig.kind === 'provider' && worldStyle === undefined ? null : showMap &&
        providerConfig.kind === 'provider' ? (
        <Map
          key={mapKey}
          accessibilityLabel={accessibilityLabel}
          style={StyleSheet.absoluteFill}
          mapStyle={worldStyle ?? providerConfig.provider.styleUrl}
          attribution={false}
          logo={false}
          compass={false}
          scaleBar={false}
          tintColor={tokens.map.controlText}
          onDidFinishLoadingStyle={() => {
            cover.markDrawn();
            setLifecycle((current) => transitionMapLifecycle(current, 'style-loaded'));
            if (fitBounds) {
              const pad = fitBounds.padding;
              cameraRef.current?.fitBounds(fitBounds.bounds, {
                padding: { top: pad, right: pad, bottom: pad, left: pad },
                duration: fitBounds.duration
              });
            }
            onStyleReady?.();
          }}
          onDidFailLoadingMap={() => {
            // A world style that won't load falls back to the provider's own.
            if (worldStyle) setStyleFailed(true);
            else setLifecycle((current) => transitionMapLifecycle(current, 'style-failed'));
          }}
          onRegionDidChange={onRegionChanged}
        >
          <Camera ref={cameraRef} initialViewState={initialViewState} />
          <LocalGeoJsonLayers
            layers={localLayers}
            tokens={tokens}
            world={gameWorldFor(colorScheme)}
          />
          {children}
        </Map>
      ) : (
        <FallbackSurface
          message={fallbackMessage}
          canRetry={providerConfig.kind === 'provider' && !fallbackState}
          onRetry={retry}
        />
      )}

      {showMap && providerConfig.kind === 'provider' && cover.covered && (
        <MapLoadingCover colour={groundColour} />
      )}
      {showMap && showControls && (
        <MapControls
          compact={compactControls}
          camera={camera}
          tokens={tokens}
          onZoomIn={() => zoom(1)}
          onZoomOut={() => zoom(-1)}
          onResetNorth={resetNorth}
          {...(tilt ? { onToggleTilt: flipTilt } : {})}
          onRecenter={recenter}
          recenterDisabled={!(recenterEnabled ?? Boolean(onRequestRecenter))}
        />
      )}
      {isProviderMap && showControls && controlOverlay}
      {showAttribution && isProviderMap && providerConfig.kind === 'provider' && (
        <Text
          accessible
          maxFontSizeMultiplier={1.3}
          accessibilityLabel={`Map attribution: ${providerConfig.provider.attribution}`}
          style={[
            styles.attribution,
            !showControls && { right: space.sm, maxWidth: '100%' },
            { backgroundColor: tokens.map.scrim, color: tokens.map.controlText }
          ]}
        >
          {providerConfig.provider.attribution}
        </Text>
      )}
    </View>
  );
}

function FallbackSurface({
  message,
  canRetry,
  onRetry
}: {
  message: string;
  canRetry: boolean;
  onRetry: () => void;
}) {
  const { tokens } = useAppTheme();
  return (
    <View style={[styles.fallback, { backgroundColor: tokens.background.surfaceInset }]}>
      <View
        importantForAccessibility="no"
        style={[styles.fallbackOrbit, { borderColor: tokens.route.line }]}
      />
      <Text style={[styles.fallbackTitle, { color: tokens.text.primary }]}>{message}</Text>
      <Text style={[styles.fallbackDetail, { color: tokens.text.secondary }]}>
        Use the list for all available details.
      </Text>
      {canRetry && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry map details"
          onPress={onRetry}
          style={[
            styles.retry,
            { borderColor: tokens.border.subtle, backgroundColor: tokens.map.control }
          ]}
        >
          <Text style={[styles.retryText, { color: tokens.map.controlText }]}>Retry</Text>
        </Pressable>
      )}
    </View>
  );
}

function MapControls({
  compact,
  camera,
  tokens,
  onZoomIn,
  onZoomOut,
  onResetNorth,
  onToggleTilt,
  onRecenter,
  recenterDisabled
}: {
  compact: boolean;
  camera: MapCameraState;
  tokens: ReturnType<typeof useAppTheme>['tokens'];
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetNorth: () => void;
  /** Present only on maps that offer the tilted 3D view. */
  onToggleTilt?: () => void;
  onRecenter: () => void;
  recenterDisabled: boolean;
}) {
  const control = [
    styles.control,
    { backgroundColor: tokens.map.control, borderColor: tokens.border.subtle }
  ];
  const controlText = { color: tokens.map.controlText };
  return (
    <>
      {!compact && (
        <View style={styles.controls} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset compass to north"
            onPress={onResetNorth}
            style={control}
          >
            {/* A compass: the N turns with the map so it always points north. */}
            <Text
              allowFontScaling={false}
              style={[
                styles.controlText,
                controlText,
                { transform: [{ rotate: `${-camera.bearing}deg` }] }
              ]}
            >
              N
            </Text>
          </Pressable>
          {onToggleTilt && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={camera.pitch > 0 ? 'Show the map flat' : 'Show the map in 3D'}
              accessibilityState={{ selected: camera.pitch > 0 }}
              onPress={onToggleTilt}
              style={control}
            >
              <Text allowFontScaling={false} style={[styles.tiltText, controlText]}>
                {camera.pitch > 0 ? '2D' : '3D'}
              </Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
            onPress={onZoomIn}
            style={control}
          >
            <Text allowFontScaling={false} style={[styles.controlText, controlText]}>
              +
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
            onPress={onZoomOut}
            style={control}
          >
            <Text allowFontScaling={false} style={[styles.controlText, controlText]}>
              −
            </Text>
          </Pressable>
        </View>
      )}
      {/* Recenter sits in the thumb zone, bottom right (component plan 4.8). */}
      <View style={styles.locate} pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            camera.mode === 'follow' ? 'Following current location' : 'Recenter current location'
          }
          accessibilityState={{ disabled: recenterDisabled, selected: camera.mode === 'follow' }}
          disabled={recenterDisabled}
          onPress={onRecenter}
          style={[...control, recenterDisabled && styles.controlDisabled]}
        >
          <NavigationIcon name="locate" color={tokens.map.controlText} />
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 240, overflow: 'hidden' },
  fallback: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 24 },
  fallbackOrbit: {
    borderRadius: 96,
    borderWidth: 2,
    height: 132,
    position: 'absolute',
    transform: [{ rotate: '-18deg' }],
    width: 220
  },
  fallbackTitle: { fontSize: 17, fontWeight: '700', textAlign: 'center' },
  fallbackDetail: { fontSize: 14, lineHeight: 20, marginTop: 6, textAlign: 'center' },
  retry: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    justifyContent: 'center',
    marginTop: space.lg,
    minHeight: 48,
    paddingHorizontal: 18
  },
  retryText: { fontSize: 14, fontWeight: '700' },
  controls: { gap: space.sm, position: 'absolute', right: 12, top: 12 },
  locate: { bottom: 36, position: 'absolute', right: 12 },
  control: {
    alignItems: 'center',
    borderRadius: radius.sheet,
    borderWidth: 1,
    height: 48,
    justifyContent: 'center',
    minHeight: 48,
    minWidth: 48,
    width: 48
  },
  controlDisabled: { opacity: 0.5 },
  controlText: { fontSize: 20, fontWeight: '700' },
  tiltText: { fontSize: 15, fontWeight: '700' },
  attribution: {
    bottom: 8,
    fontSize: assertAttributionFontSize(attributionFontSize),
    left: 8,
    lineHeight: 16,
    maxWidth: '72%',
    paddingHorizontal: 6,
    paddingVertical: space.xs,
    position: 'absolute'
  }
});
