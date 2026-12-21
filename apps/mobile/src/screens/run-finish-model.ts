import type { LocalGeoJsonLayer } from '../maps/LocalGeoJsonLayers';
import { countUpValue } from '../components/count-up-model';
import { durationLabel } from './run-log-model';
import { linesFromGeometry, type StatCell } from './run-detail-layout-model';
import { sliceRoute } from './route-draw-model';

/**
 * The moment a finished run counts (docs/plans/motion-and-feel.md): its route
 * draws itself, then distance and time count up. All of it ends within 1.5 s.
 */
export const FINISH_ROUTE_MS = 700;
const DISTANCE = { delayMs: 350, durationMs: 550 };
const TIME = { delayMs: 850, durationMs: 550 };
export const FINISH_MOMENT_MS = TIME.delayMs + TIME.durationMs;

/**
 * Runs saved since the app opened whose result hasn't been seen yet. The
 * moment waits for the server's answer, however late, and belongs to a run
 * just finished: opening an old one never plays it, nor does coming back.
 */
const waiting = new Set<string>();
export const runFinished = (runId: string): void => void waiting.add(runId);
export const isFinishWaiting = (runId: string): boolean => waiting.has(runId);
export const finishShown = (runId: string): void => void waiting.delete(runId);

/** The run's distance and time cells, counting up. Pace stays still: it isn't an amount that grows. */
export const countingCells = (
  cells: readonly StatCell[],
  distanceKm: string,
  seconds: number
): StatCell[] =>
  cells.map((cell) => {
    const to = Number(distanceKm);
    if (cell.label === 'Distance' && Number.isFinite(to))
      return { ...cell, count: { to, format: (value) => `${value.toFixed(2)} km`, ...DISTANCE } };
    if (cell.label === 'Elapsed time')
      return { ...cell, count: { to: seconds, format: durationLabel, ...TIME } };
    return cell;
  });

/** How much of the route is drawn, 0 to 1. */
export const finishRouteFraction = (elapsedMs: number): number =>
  countUpValue(1, elapsedMs, 0, FINISH_ROUTE_MS);

/** The route drawn as far as `fraction`; the loop's shading waits for the whole line. */
export const drawnRouteLayers = (
  layers: readonly LocalGeoJsonLayer[],
  fraction: number
): readonly LocalGeoJsonLayer[] => {
  if (fraction >= 1) return layers;
  return layers
    .filter((layer) => layer.kind === 'line')
    .map((layer) => {
      const { lines } = sliceRoute(
        linesFromGeometry(layer.data.features[0]?.geometry) ?? [],
        fraction
      );
      return {
        ...layer,
        data: {
          type: 'FeatureCollection' as const,
          features: lines.length
            ? [
                {
                  type: 'Feature' as const,
                  properties: {},
                  geometry: { type: 'MultiLineString' as const, coordinates: lines }
                }
              ]
            : []
        }
      };
    });
};
