export type MapLifecycleState =
  'loading' | 'ready' | 'offline' | 'style-error' | 'tile-error' | 'fallback';

export type MapCameraMode = 'follow' | 'free-pan';
export type MapSheetState = 'collapsed' | 'half' | 'expanded' | 'list';

export interface MapCameraState {
  readonly mode: MapCameraMode;
  readonly zoom: number;
  readonly bearing: number;
  /** Camera tilt in degrees: 0 looks straight down, TILT_PITCH sees the street in 3D. */
  readonly pitch: number;
}

export const initialMapCameraState: MapCameraState = {
  mode: 'free-pan',
  zoom: 12,
  bearing: 0,
  pitch: 0
};

/**
 * The tilt a 3D run map uses: low enough to see the next few blocks stand up,
 * high enough that the street ahead isn't lost behind them. Steeper angles
 * also pulled in far more tiles towards the horizon for little gain.
 */
export const TILT_PITCH = 55;

export const applyNativeCameraState = (
  camera: MapCameraState,
  viewState: Pick<MapCameraState, 'zoom' | 'bearing'> & { readonly pitch?: number },
  userInteraction: boolean
): MapCameraState => ({
  mode: userInteraction ? 'free-pan' : camera.mode,
  // While following, the zoom is the one asked for. The map also reports its
  // opening city view once the style loads, which arrived after following had
  // started and left a whole run drawn as a dot (found on the iOS Simulator).
  zoom: !userInteraction && camera.mode === 'follow' ? camera.zoom : viewState.zoom,
  bearing: viewState.bearing,
  pitch: viewState.pitch ?? camera.pitch
});

/** Tilted maps go flat, flat maps tilt to 3D. */
export const toggleTilt = (camera: MapCameraState): MapCameraState => ({
  ...camera,
  pitch: camera.pitch > 0 ? 0 : TILT_PITCH
});

/** A camera move for the native map, with every angle spelled out so none resets. */
export const cameraView = (camera: MapCameraState) => ({
  zoom: camera.zoom,
  bearing: camera.bearing,
  pitch: camera.pitch
});

export const transitionMapLifecycle = (
  current: MapLifecycleState,
  event:
    | 'style-loaded'
    | 'offline'
    | 'style-failed'
    | 'tile-failed'
    | 'retry'
    | 'background'
    | 'foreground'
): MapLifecycleState => {
  if (event === 'offline') return 'offline';
  if (event === 'style-failed') return 'style-error';
  if (event === 'tile-failed') return 'tile-error';
  if (event === 'retry' || event === 'foreground') return 'loading';
  if (event === 'background') return current === 'loading' ? 'fallback' : current;
  return 'ready';
};

export const enterFreePan = (camera: MapCameraState): MapCameraState => ({
  ...camera,
  mode: 'free-pan'
});

/**
 * Street level, for a map that follows you on a run: close enough to see the
 * next turn and a quest stop 200 m away. City zoom (11–12) put the whole of
 * Mumbai on screen and the runner was a dot.
 */
export const FOLLOW_ZOOM = 17;

/**
 * Start following you, closing in to street level if the map is further out.
 * A map that offers 3D starts tilted, the way the street looks ahead of you.
 */
export const startFollowing = (
  camera: MapCameraState,
  tilt = false,
  zoom = FOLLOW_ZOOM
): MapCameraState => ({
  ...camera,
  mode: 'follow',
  zoom: Math.max(camera.zoom, zoom),
  pitch: tilt ? TILT_PITCH : camera.pitch
});

export const recenterMap = (camera: MapCameraState): MapCameraState => ({
  ...camera,
  mode: 'follow'
});

export const resetCompass = (camera: MapCameraState): MapCameraState => ({ ...camera, bearing: 0 });

/** Reduced motion keeps camera updates immediate without changing follow state. */
export const shouldAnimateCamera = (reduceMotion: boolean): boolean => !reduceMotion;

export const adjustMapZoom = (camera: MapCameraState, amount: number): MapCameraState => ({
  ...camera,
  zoom: Math.max(1, Math.min(22, camera.zoom + amount))
});

export const resolveSheetState = (
  state: MapSheetState,
  action: 'collapse' | 'expand' | 'show-list'
): MapSheetState => {
  if (action === 'show-list') return 'list';
  if (action === 'collapse') return 'collapsed';
  if (state === 'collapsed') return 'half';
  return 'expanded';
};

export const attributionFontSize = 12;
export const assertAttributionFontSize = (fontSize: number): number => {
  if (fontSize < attributionFontSize) throw new Error('Map attribution must be at least 12sp.');
  return fontSize;
};

/** Bounds renderer work without changing the stored local trace. */
export const decimateCoordinates = <T>(coordinates: readonly T[], maximum = 500): readonly T[] => {
  if (coordinates.length <= maximum) return coordinates;
  const stride = Math.ceil(coordinates.length / maximum);
  const sampled = coordinates.filter((_, index) => index % stride === 0);
  const finalCoordinate = coordinates.at(-1);
  if (finalCoordinate !== undefined && sampled.at(-1) !== finalCoordinate)
    sampled.push(finalCoordinate);
  return sampled;
};

/** Mumbai, the launch city: where a map opens before it knows where you are. */
export const LAUNCH_CITY_CENTRE: readonly [number, number] = [72.8777, 19.076];
const CITY_ZOOM = 11;

/**
 * Where a map opens. Your own position when one is known, otherwise the
 * launch city at city zoom, never the whole world: a run that starts before
 * the first GPS fix used to open on every continent at zoom 1.
 */
export const startingView = (
  initialCenter: readonly [number, number] | undefined,
  liveCenter: readonly [number, number] | undefined
): { center: [number, number]; zoom: number } => {
  const known = initialCenter ?? liveCenter;
  return known
    ? { center: [known[0], known[1]], zoom: initialMapCameraState.zoom }
    : { center: [LAUNCH_CITY_CENTRE[0], LAUNCH_CITY_CENTRE[1]], zoom: CITY_ZOOM };
};

export interface MapSize {
  readonly width: number;
  readonly height: number;
}

/** Space kept clear on each side of fitted bounds. */
export interface FitPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** Whether a view has any area left once the padding is taken off. */
export const hasRoomFor = (size: MapSize | undefined, padding: FitPadding): boolean =>
  size !== undefined &&
  size.width > padding.left + padding.right &&
  size.height > padding.top + padding.bottom;
