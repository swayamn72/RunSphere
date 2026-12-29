import { memo } from 'react';
import type { FeatureCollection, GeoJsonProperties, Geometry, Position } from 'geojson';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import type { SemanticTokens } from '@runsphere/ui';
import { decimateCoordinates } from './map-model';
import { gameWorld, type GameWorldPalette } from '../theme/game-world';
import { PulsingLineLayer } from './PulsingLineLayer';

export interface LocalGeoJsonLayer {
  readonly id: string;
  /** `loop-ready` only: the line breathes to say the loop can be closed. */
  readonly pulse?: boolean;
  readonly data: FeatureCollection<Geometry, GeoJsonProperties>;
  /**
   * `fill` draws held territory cells (milestone 4.5). A cell is a shape and
   * nothing else — it carries no holder, so it is painted one way whether it is
   * the reader's or somebody else's, distinguished only by opacity.
   *
   * `guide` draws an accepted route suggestion (`map-ux.md` section 1.5). It is
   * deliberately a different style from `line`: the solid lime trace is where
   * the runner *has been*, and a guide is a reference they are free to ignore.
   * Painting the two alike would turn a suggestion into an instruction.
   *
   * `ghost` draws how far the holder had got by now (`screens.md` LR.1), and
   * `ghost-head` marks where they are. A third distinct style, because a live
   * screen can carry all three at once — your trace, the route you accepted,
   * and somebody else's run — and three lines a runner cannot tell apart at a
   * glance is worse than two.
   */
  readonly kind:
    | 'line'
    | 'circle'
    | 'fill'
    | 'live-turf'
    | 'guide'
    | 'ghost'
    | 'ghost-head'
    | 'run-glow'
    | 'runner-location'
    | 'loop-return'
    | 'loop-ready'
    | 'drawn-route'
    | 'route-head'
    | 'route-start'
    | 'route-finish'
    | 'quest-route'
    | 'quest-stop';
  /**
   * `drawn-route` only: a `line-gradient` expression over `line-progress`
   * (M9 9.18). The source then turns on `lineMetrics`, which gradients need.
   */
  readonly gradient?: unknown[];
  /** Markers only: hidden markers stay in place at radius 0, so they can pop in. */
  readonly visible?: boolean;
  /** Live territory taps resolve the holder from memory. Only the claim id is on the map. */
  readonly onClaimPress?: (claimId: string) => void;
  readonly selectedClaimId?: string;
}

const decimateGeometry = (geometry: Geometry): Geometry => {
  if (geometry.type === 'LineString') {
    return { ...geometry, coordinates: [...decimateCoordinates<Position>(geometry.coordinates)] };
  }
  if (geometry.type === 'MultiLineString') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((line) => [...decimateCoordinates<Position>(line)])
    };
  }
  return geometry;
};

/** Decimates each route line without joining separate private segments. */
export const createRendererLocalGeoJson = (
  data: FeatureCollection<Geometry, GeoJsonProperties>
): FeatureCollection<Geometry, GeoJsonProperties> => ({
  ...data,
  features: data.features.map((feature) =>
    feature.geometry ? { ...feature, geometry: decimateGeometry(feature.geometry) } : feature
  )
});

// Geometry objects are immutable snapshots. Sharing a snapshot between the route
// and its glow must not project/stringify it twice, or again on a clock/style tick.
// Weak keys release the private renderer-local payload when its snapshot is gone.
const preparedGeometry = new WeakMap<LocalGeoJsonLayer['data'], string>();
const TOP_LAYER_ID = 'private-local-overlay-top';
const EMPTY_OVERLAY_JSON = '{"type":"FeatureCollection","features":[]}';

// MapLibre Android cannot safely reset beforeId from a string to null. This
// empty, permanent top layer lets conditional overlays change without any
// retained layer losing its anchor. It contains no location or visible paint.
const OverlayTop = memo(function OverlayTop() {
  return (
    <GeoJSONSource id={`${TOP_LAYER_ID}-source`} data={EMPTY_OVERLAY_JSON}>
      <Layer id={TOP_LAYER_ID} type="circle" />
    </GeoJSONSource>
  );
});
const rendererJson = (data: LocalGeoJsonLayer['data']): string => {
  const known = preparedGeometry.get(data);
  if (known !== undefined) return known;
  const prepared = JSON.stringify(createRendererLocalGeoJson(data));
  preparedGeometry.set(data, prepared);
  return prepared;
};

interface RendererLayerProps {
  readonly layer: LocalGeoJsonLayer;
  readonly tokens: SemanticTokens;
  readonly world: GameWorldPalette;
  readonly beforeId: string | undefined;
}

const sameLayer = (left: LocalGeoJsonLayer, right: LocalGeoJsonLayer): boolean =>
  left === right ||
  (Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([key, value]) =>
      Object.is(value, right[key as keyof LocalGeoJsonLayer])
    ));

const RendererLayer = memo(
  function RendererLayer({ layer, tokens, world, beforeId }: RendererLayerProps) {
    if (layer.kind === 'live-turf') {
      // Both edges and fills belong under every trail chunk, including those
      // already mounted when the network response arrives.
      const outline = `${layer.id}-outline`;
      return (
        <GeoJSONSource
          id={`${layer.id}-source`}
          data={rendererJson(layer.data)}
          onPress={(event) => {
            const id = event.nativeEvent.features[0]?.properties?.claimId;
            if (typeof id === 'string') layer.onClaimPress?.(id);
          }}
        >
          <Layer
            id={`${layer.id}-layer`}
            beforeId={outline}
            type="fill"
            paint={{
              'fill-color': ['get', 'colour'],
              'fill-opacity': [
                'case',
                ['==', ['get', 'claimId'], layer.selectedClaimId ?? ''],
                0.35,
                0.18
              ]
            }}
          />
          <Layer
            id={outline}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            layout={{ 'line-join': 'round' }}
            paint={{
              'line-color': [
                'case',
                ['==', ['get', 'colour'], tokens.zone.owned],
                world.loop.ready,
                ['get', 'colour']
              ],
              'line-width': 2,
              'line-opacity': 0.9
            }}
          />
        </GeoJSONSource>
      );
    }
    return (
      <GeoJSONSource
        key={layer.id}
        id={`${layer.id}-source`}
        data={rendererJson(layer.data)}
        {...(layer.kind === 'drawn-route' ? { lineMetrics: true } : {})}
      >
        {layer.kind === 'drawn-route' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-width': 5,
              'line-opacity': 0.95,
              ...(layer.gradient
                ? { 'line-gradient': layer.gradient as never }
                : { 'line-color': world.route.quick })
            }}
          />
        ) : layer.kind === 'route-head' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="circle"
            paint={{
              'circle-color': world.route.head,
              'circle-radius': 6,
              'circle-blur': 0.4,
              'circle-opacity': layer.visible === false ? 0 : 0.95
            }}
          />
        ) : layer.kind === 'runner-location' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="circle"
            paint={{
              'circle-color': world.route.quick,
              'circle-radius': 8,
              'circle-stroke-color': world.route.markerRim,
              'circle-stroke-width': 3,
              'circle-pitch-alignment': 'viewport'
            }}
          />
        ) : layer.kind === 'route-start' || layer.kind === 'route-finish' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="circle"
            paint={{
              'circle-color': layer.kind === 'route-start' ? world.route.start : world.route.finish,
              'circle-radius': layer.visible === false ? 0 : 7,
              'circle-radius-transition': { duration: 260, delay: 0 },
              'circle-stroke-color': world.route.markerRim,
              'circle-stroke-width': layer.visible === false ? 0 : 2
            }}
          />
        ) : layer.kind === 'quest-route' ? (
          // A suggested order, not directions: dashed so it never reads as
          // a street-accurate line (`quest-map-model.ts`).
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': world.quest.marker,
              'line-width': 4,
              'line-opacity': 0.95,
              'line-dasharray': [1.5, 1.2]
            }}
          />
        ) : layer.kind === 'quest-stop' ? (
          // A route or area stop's own shape; turns the passed colour once
          // the live run has covered it.
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': ['case', ['get', 'passed'], world.quest.passed, world.quest.rim],
              'line-width': 6,
              'line-opacity': 0.9
            }}
          />
        ) : layer.kind === 'run-glow' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            paint={{
              'line-color': world.route.markerRim,
              'line-width': 9,
              'line-blur': 1,
              'line-opacity': 0.9
            }}
          />
        ) : layer.kind === 'loop-return' || layer.kind === 'loop-ready' ? (
          <PulsingLineLayer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            active={layer.pulse === true}
            everyMs={900}
            fadeMs={750}
            bright={1}
            dim={0.5}
            paint={{
              'line-color': layer.kind === 'loop-ready' ? world.loop.ready : world.loop.returning,
              'line-width': 4,
              'line-dasharray': [1.2, 1.8]
            }}
          />
        ) : layer.kind === 'fill' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="fill"
            paint={{
              'fill-color': tokens.route.fill,
              'fill-outline-color': world.route.quick,
              // The reader's own cells read stronger than the rest. Nothing
              // else separates them, because nothing else may be shown.
              'fill-opacity': ['case', ['get', 'isSelf'], 0.55, 0.25]
            }}
          />
        ) : layer.kind === 'line' ? (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            paint={{
              'line-color': world.route.quick,
              'line-width': 5,
              'line-opacity': 0.92
            }}
          />
        ) : layer.kind === 'ghost' ? (
          // Cool and solid against a lime trace and a white dashed guide:
          // colour, not pattern, is what separates it, because the ghost line
          // moves and a moving dash reads as a rendering fault.
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            paint={{
              'line-color': tokens.status.info,
              'line-width': 4,
              'line-opacity': 0.8
            }}
          />
        ) : layer.kind === 'ghost-head' ? (
          // Where the holder had got to. Translucent on purpose: it is a
          // record of somebody else's run, not another runner on the road.
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="circle"
            paint={{
              'circle-color': tokens.status.info,
              'circle-radius': 7,
              'circle-opacity': 0.75,
              'circle-stroke-color': tokens.checkpoint.outline,
              'circle-stroke-width': 2,
              'circle-stroke-opacity': 0.9
            }}
          />
        ) : layer.kind === 'guide' ? (
          // Thinner, dashed, half-opacity, and white rather than lime, so a
          // glance tells the two lines apart without a legend.
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="line"
            paint={{
              'line-color': tokens.checkpoint.outline,
              'line-width': 3,
              'line-opacity': 0.5,
              'line-dasharray': [2, 2]
            }}
          />
        ) : (
          <Layer
            id={`${layer.id}-layer`}
            {...(beforeId ? { beforeId } : {})}
            type="circle"
            paint={{
              'circle-color': tokens.checkpoint.fill,
              'circle-radius': 8,
              'circle-stroke-color': tokens.checkpoint.outline,
              'circle-stroke-width': 2
            }}
          />
        )}
      </GeoJSONSource>
    );
  },
  (before, after) =>
    before.tokens === after.tokens &&
    before.world === after.world &&
    before.beforeId === after.beforeId &&
    sameLayer(before.layer, after.layer)
);

/**
 * App GeoJSON stays renderer-local, never a provider URL, header or log. Each
 * stable source subtree survives unrelated clock, camera and overlay updates.
 * A serialized snapshot also avoids MapLibre's object-to-JSON work on style changes.
 */
export function LocalGeoJsonLayers({
  layers,
  tokens,
  world = gameWorld
}: {
  layers: readonly LocalGeoJsonLayer[];
  tokens: SemanticTokens;
  /** Day or night map palette (ADR-0017). */
  world?: GameWorldPalette;
}) {
  return (
    <>
      {layers.map((layer, index) => (
        <RendererLayer
          key={layer.id}
          layer={layer}
          tokens={tokens}
          world={world}
          beforeId={layers[index + 1] ? `${layers[index + 1]!.id}-layer` : TOP_LAYER_ID}
        />
      ))}
      <OverlayTop />
    </>
  );
}
