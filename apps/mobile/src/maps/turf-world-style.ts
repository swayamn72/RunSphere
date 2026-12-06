import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import { gameWorldFor, type GameWorldPalette } from '../theme/game-world';

export type MapScheme = 'light' | 'dark';

export interface TurfWorldOptions {
  /** Extruded 3D buildings from street zoom in. On unless the runner turned them off. */
  buildings?: boolean;
}

/** Below this zoom the blocks are too small to read as buildings and only cost frames. */
export const BUILDINGS_MIN_ZOOM = 15;

type StyleLayer = StyleSpecification['layers'][number];

/**
 * The provider's style redrawn as the Turf world: its own vector source and
 * road and label filters, in the night or day palette (ADR-0017), with only the
 * layers a runner needs. Returns undefined for a style it can't read, and the
 * caller falls back to the provider's style untouched.
 */
export function turfWorldStyle(
  style: StyleSpecification,
  scheme: MapScheme = 'dark',
  { buildings = true }: TurfWorldOptions = {}
): StyleSpecification | undefined {
  if (style.version !== 8 || !Array.isArray(style.layers)) return undefined;
  const world = gameWorldFor(scheme);
  const day = scheme === 'light';
  const water: StyleLayer[] = [];
  const roads: StyleLayer[] = [];
  const labels: StyleLayer[] = [];
  let tiles: string | undefined;
  let buildingSource: string | undefined;

  for (const layer of style.layers) {
    if (!('source-layer' in layer)) continue;
    const source = layer['source-layer'];
    if ('source' in layer && typeof layer.source === 'string') tiles ??= layer.source;
    if (source === 'building' && 'source' in layer && typeof layer.source === 'string') {
      buildingSource ??= layer.source;
    } else if (layer.type === 'fill' && source === 'water') {
      water.push({ ...layer, paint: { 'fill-color': world.map.water } });
    } else if (
      layer.type === 'line' &&
      source === 'transportation' &&
      /motorway|trunk|primary|secondary|tertiary|minor|street|residential/i.test(layer.id) &&
      !/rail|transit|path|ferry/i.test(layer.id)
    ) {
      const minor = /minor|street|residential/.test(layer.id);
      roads.push({
        ...layer,
        paint: {
          ...layer.paint,
          'line-color': /casing/.test(layer.id) ? world.map.roadCasing : world.map.road,
          // White roads on paper need their full weight to read at all.
          'line-opacity': day ? 1 : minor ? 0.6 : 0.9
        }
      });
    } else if (
      layer.type === 'symbol' &&
      source === 'place' &&
      /neighbou?rhood|suburb|quarter|^label_(other|village|town|city|city_capital)$/i.test(layer.id)
    ) {
      labels.push({
        ...layer,
        paint: {
          'text-color': world.map.label,
          'text-halo-color': world.map.night,
          'text-halo-width': 2
        }
      });
    }
  }

  if (!roads.some((layer) => layer.type === 'line')) return undefined;

  const greens = tiles ? greenSpace(tiles, world.map) : [];

  // Blocks rise out of the ground as you zoom in, rather than popping up at
  // full height, and sit below the labels so names stay on top.
  const extrusion: StyleLayer[] =
    buildings && buildingSource
      ? [
          {
            id: 'turf-buildings-3d',
            type: 'fill-extrusion',
            source: buildingSource,
            'source-layer': 'building',
            minzoom: BUILDINGS_MIN_ZOOM,
            paint: {
              'fill-extrusion-color': world.map.building,
              'fill-extrusion-height': [
                'interpolate',
                ['linear'],
                ['zoom'],
                BUILDINGS_MIN_ZOOM,
                0,
                BUILDINGS_MIN_ZOOM + 0.6,
                ['coalesce', ['get', 'render_height'], 0]
              ],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              // Solid blocks: see-through ones stacked into murky smudges when tilted.
              'fill-extrusion-opacity': 0.92,
              'fill-extrusion-vertical-gradient': true
            }
          }
        ]
      : [];

  return {
    ...style,
    // A low sun from the south-west lights the faces of the blocks differently,
    // so a tilted street reads as 3D rather than as flat brown shapes.
    light: {
      anchor: 'map',
      color: world.map.sun,
      intensity: day ? 0.4 : 0.45,
      position: [1.3, 210, 40]
    },
    layers: [
      {
        id: 'turf-night-background',
        type: 'background',
        paint: { 'background-color': world.map.night }
      },
      ...greens,
      ...water,
      ...roads,
      ...extrusion,
      ...labels
    ]
  };
}

/**
 * Parks, grass, woods and sports grounds, drawn from the tiles themselves.
 * The provider's light style only paints parks and woods, so maidans, gardens
 * and playing fields, which the tiles file under landcover grass and landuse,
 * showed as bare ground. The colours are opaque on purpose: these areas overlap
 * a lot, and see-through fills stacked into darker blotches where they did.
 * Greens lean blue of the lime accent so a park never reads as turf you own.
 */
function greenSpace(tiles: string, map: GameWorldPalette['map']): StyleLayer[] {
  const polygons = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
  const ofClass = (classes: string[]) => [
    'all',
    polygons,
    ['match', ['get', 'class'], classes, true, false]
  ];
  return [
    {
      id: 'turf-green-grass',
      type: 'fill',
      source: tiles,
      'source-layer': 'landcover',
      filter: ofClass(['grass']),
      paint: { 'fill-color': map.grass, 'fill-antialias': false }
    },
    {
      id: 'turf-green-wood',
      type: 'fill',
      source: tiles,
      'source-layer': 'landcover',
      filter: ofClass(['wood', 'wetland']),
      paint: { 'fill-color': map.wood, 'fill-antialias': false }
    },
    {
      id: 'turf-green-park',
      type: 'fill',
      source: tiles,
      'source-layer': 'park',
      filter: polygons,
      paint: { 'fill-color': map.park, 'fill-antialias': false }
    },
    {
      id: 'turf-green-grounds',
      type: 'fill',
      source: tiles,
      'source-layer': 'landuse',
      filter: ofClass(['pitch', 'playground', 'cemetery']),
      paint: { 'fill-color': map.pitch, 'fill-antialias': false }
    },
    {
      id: 'turf-green-track',
      type: 'fill',
      source: tiles,
      'source-layer': 'landuse',
      filter: ofClass(['track']),
      paint: { 'fill-color': map.track, 'fill-antialias': false }
    }
  ] as StyleLayer[];
}
