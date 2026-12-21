import { useEffect, useMemo, useState } from 'react';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  SPREAD_MS,
  SPREAD_SETTLE_MS,
  SPREAD_STEP_MS,
  spreadGeometry,
  spreadProgress
} from './claim-spread-model';

/**
 * Ground just claimed, filling with its new holder's colour from the centre
 * out. The beat lives here, so each step redraws this one shape and not the map
 * screen around it. It takes no taps, and its timer stops when it arrives.
 */
export function ClaimSpread({
  ground,
  centre,
  colour,
  casing,
  playing,
  startsAt
}: {
  ground: Polygon | MultiPolygon;
  centre: readonly [number, number];
  colour: string;
  /** Under the outline on a light map, where lime alone has no edge. */
  casing?: string | undefined;
  /** False draws the finished ground, still. */
  playing: boolean;
  /** When it begins, in `Date.now()` time, so a map drawn again partway carries on. */
  startsAt: number;
}) {
  const [progress, setProgress] = useState(() => spreadProgress(Date.now() - startsAt));

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const elapsed = Date.now() - startsAt;
      setProgress(spreadProgress(elapsed));
      if (elapsed >= SPREAD_MS) clearInterval(timer);
    }, SPREAD_STEP_MS);
    return () => clearInterval(timer);
  }, [playing, startsAt]);

  const shown = playing ? progress : 1;
  const data = useMemo<Feature<Polygon | MultiPolygon>>(
    () => ({
      type: 'Feature',
      properties: {},
      geometry: spreadGeometry(ground, centre, shown)
    }),
    [centre, ground, shown]
  );

  return (
    <GeoJSONSource id="turf-claim-spread" data={data}>
      <Layer
        id="turf-claim-spread-fill"
        type="fill"
        paint={{
          'fill-color': colour,
          // Strong while it travels, so it covers what was there; then the
          // strength your ground always has.
          'fill-opacity': shown < 1 ? 0.7 : 0.36,
          'fill-opacity-transition': { duration: playing ? SPREAD_SETTLE_MS : 0, delay: 0 }
        }}
      />
      {casing && (
        <Layer
          id="turf-claim-spread-casing"
          type="line"
          paint={{ 'line-color': casing, 'line-width': 4.5, 'line-opacity': 0.55 }}
        />
      )}
      <Layer
        id="turf-claim-spread-outline"
        type="line"
        paint={{ 'line-color': colour, 'line-width': 2.5, 'line-opacity': 0.9 }}
      />
    </GeoJSONSource>
  );
}
