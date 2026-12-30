import { turfPointsLabel, DEFAULT_CLAIM_RULE, haversineMetres } from '@runsphere/domain';
import type { ActivityDetailResponse, ActivityLifecycleStatus } from '@runsphere/contracts';
import type { FeatureCollection, GeoJsonProperties, Geometry, Position } from 'geojson';
import type { LocalGeoJsonLayer } from '../maps/LocalGeoJsonLayers';

export type SyncActivityStatus = ActivityLifecycleStatus;

export const isKnownRemoteStatus = (status: unknown): status is SyncActivityStatus =>
  ['received', 'validating', 'accepted', 'rejected', 'derived', 'deleted'].includes(
    status as string
  );
export type ActivityResultDetail = Omit<ActivityDetailResponse, 'id'> & { readonly id?: string };

export type ActivityResultPresentation =
  | { readonly state: 'validated'; readonly detail: ActivityResultDetail }
  | { readonly state: 'rejected'; readonly detail?: ActivityResultDetail }
  | { readonly state: 'deleted' }
  | { readonly state: 'pending' };

/** A cached lifecycle status never validates totals, but terminal outcomes must remain truthful offline. */
export const activityResultPresentation = (
  detail: ActivityResultDetail | undefined,
  remoteStatus?: ActivityLifecycleStatus
): ActivityResultPresentation => {
  if (detail?.status === 'derived' && detail.summary) return { state: 'validated', detail };
  if (detail?.status === 'rejected') return { state: 'rejected', detail };
  if (detail?.status === 'deleted' || remoteStatus === 'deleted') return { state: 'deleted' };
  if (remoteStatus === 'rejected') return { state: 'rejected' };
  return { state: 'pending' };
};

const validPosition = (position: unknown): position is Position =>
  Array.isArray(position) &&
  position.length >= 2 &&
  position.every(
    (value, index) => index > 1 || (typeof value === 'number' && Number.isFinite(value))
  );

const validLine = (line: unknown): line is Position[] =>
  Array.isArray(line) && line.length >= 2 && line.every(validPosition);

export const validDerivedRouteGeometry = (geometry: unknown): Geometry | undefined => {
  if (!geometry || typeof geometry !== 'object') return undefined;
  const candidate = geometry as { type?: unknown; coordinates?: unknown };
  if (candidate.type === 'LineString' && validLine(candidate.coordinates))
    return { type: 'LineString', coordinates: candidate.coordinates };
  if (
    candidate.type === 'MultiLineString' &&
    Array.isArray(candidate.coordinates) &&
    candidate.coordinates.length > 0 &&
    candidate.coordinates.every(validLine)
  )
    return { type: 'MultiLineString', coordinates: candidate.coordinates };
  return undefined;
};

/** A route layer can be created only from a valid fetched derived-detail response. */
export const derivedResultRouteLayers = (
  presentation: ActivityResultPresentation
): readonly LocalGeoJsonLayer[] => {
  if (presentation.state !== 'validated') return [];
  const geometry = validDerivedRouteGeometry(presentation.detail.geometry);
  if (!geometry) return [];
  const data: FeatureCollection<Geometry, GeoJsonProperties> = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry }]
  };
  const route: LocalGeoJsonLayer = { id: 'server-derived-result-route', kind: 'line', data };
  // A closed whole route can be shaded on the private result. Don't bridge
  // missing stretches, privacy cuts or a tail beyond a mid-run loop.
  const line =
    geometry.type === 'LineString'
      ? geometry.coordinates
      : geometry.type === 'MultiLineString' && geometry.coordinates.length === 1
        ? geometry.coordinates[0]
        : undefined;
  if (
    !presentation.detail.summary?.loopDetected ||
    presentation.detail.summary.privacyTrimmed ||
    !line ||
    line.length < 4
  )
    return [route];
  const first = line[0]!;
  const last = line.at(-1)!;
  const point = (p: Position) => ({ longitude: p[0]!, latitude: p[1]! });
  if (haversineMetres(point(first), point(last)) > DEFAULT_CLAIM_RULE.closeWithinMetres)
    return [route];
  return [
    {
      id: 'run-loop-preview',
      kind: 'fill',
      data: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { isSelf: false },
            geometry: {
              type: 'Polygon',
              coordinates: [[...line, first]]
            }
          }
        ]
      }
    },
    route,
    {
      id: 'run-loop-finish',
      kind: 'route-finish',
      visible: true,
      data: {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: last } }
        ]
      }
    }
  ];
};

const RESULT_CENTER_SAMPLE_LIMIT = 1_024;

/**
 * Reduces untrusted derived geometry before calculating a center so a malformed
 * large result cannot create an unbounded spread/allocation in the render path.
 */
export const resultRouteBounds = (
  geometry: Geometry
): [number, number, number, number] | undefined => {
  const lines =
    geometry.type === 'LineString'
      ? [geometry.coordinates]
      : geometry.type === 'MultiLineString'
        ? geometry.coordinates
        : [];
  let minimumLongitude = Infinity;
  let maximumLongitude = -Infinity;
  let minimumLatitude = Infinity;
  let maximumLatitude = -Infinity;
  let sampled = 0;
  for (const line of lines) {
    const stride = Math.max(1, Math.ceil(line.length / RESULT_CENTER_SAMPLE_LIMIT));
    const include = (coordinate: Position | undefined) => {
      if (!coordinate || sampled >= RESULT_CENTER_SAMPLE_LIMIT) return;
      const [longitude, latitude] = coordinate;
      if (longitude === undefined || latitude === undefined) return;
      minimumLongitude = Math.min(minimumLongitude, longitude);
      maximumLongitude = Math.max(maximumLongitude, longitude);
      minimumLatitude = Math.min(minimumLatitude, latitude);
      maximumLatitude = Math.max(maximumLatitude, latitude);
      sampled += 1;
    };
    for (
      let index = 0;
      index < line.length && sampled < RESULT_CENTER_SAMPLE_LIMIT - 1;
      index += stride
    )
      include(line[index]);
    // Include the final vertex so a bounded reduction still represents route extent.
    include(line.at(-1));
    if (sampled >= RESULT_CENTER_SAMPLE_LIMIT) break;
  }
  if (!sampled) return undefined;
  return [minimumLongitude, minimumLatitude, maximumLongitude, maximumLatitude];
};

export const derivedRouteCenter = (geometry: Geometry): [number, number] | undefined => {
  const bounds = resultRouteBounds(geometry);
  return bounds ? [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2] : undefined;
};

/**
 * When to look again for a result that isn't ready. The check usually takes
 * seconds, so the totals arrive without a tap; after the last of these the
 * "Check again" button is there for anything slower.
 */
export const RESULT_CHECK_DELAYS_MS = [3_000, 5_000, 10_000, 20_000, 30_000] as const;

export const calculatedPace = (
  summary: Pick<NonNullable<ActivityResultDetail['summary']>, 'distanceMeters' | 'durationSeconds'>
): string => {
  if (summary.distanceMeters <= 0) return '—';
  const seconds = Math.round(summary.durationSeconds / (summary.distanceMeters / 1_000));
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;
};

export const CLAIM_CHECKLIST = [
  `Close a loop worth at least ${turfPointsLabel(DEFAULT_CLAIM_RULE.minAreaSqm)}.`,
  "Beat a rival's pace to take some of their turf.",
  'Longer loops can earn up to 15% Effort Grace when challenging a rival.'
] as const;

export const VERIFYING_RUN_TITLE = 'Checking run…';
export const VERIFYING_RUN_COPY = 'We’re checking your totals and looking for a loop.';

const REJECTED_FALLBACK = "Your run is saved privately, but it doesn't count toward your totals.";

/**
 * Words for a rejected run. The API sends a reason code (`no_points`,
 * `upload_incomplete`, `processing_failed`, `too_long`), which used to be printed as is, so a runner read
 * "no_points". Known codes get a sentence; an unknown code, or anything that
 * looks like one, gets the general line rather than a raw identifier.
 */
const REJECTION_COPY: Readonly<Record<string, string>> = {
  // ADR-0020: the same run arrived twice, from the phone and a watch or file.
  duplicate: 'You already have this run from another device or file, so it counts once.',
  no_points: 'No GPS data. This run won’t count toward your totals.',
  processing_failed: 'We couldn’t verify this run. It won’t count toward your totals.',
  too_long: 'This run exceeds the time limit and won’t count toward your totals.',
  upload_incomplete:
    'This run didn’t finish sending within 30 days, so its route was removed. It isn’t in your totals.'
};

export const rejectedRunLead = (reason: string | undefined): string => {
  if (!reason) return REJECTED_FALLBACK;
  const known = REJECTION_COPY[reason];
  if (known) return known;
  return /^[a-z0-9_]+$/.test(reason) ? REJECTED_FALLBACK : reason;
};
