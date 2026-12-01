import { useCallback, useEffect, useRef } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { hasRoomFor, type FitPadding, type MapSize } from './map-model';

/**
 * How long to wait for a frame before fitting anyway. A map that draws nothing
 * after its style loads has already drawn, so it has its size; without this the
 * fit would depend on one native event arriving after another.
 */
export const FIT_FALLBACK_MS = 500;

/**
 * Holds a camera fit until the native map can take it: it has drawn a frame
 * since the style loaded (or the fallback delay has passed), and its view is
 * larger than the padding around it.
 *
 * A cached style can finish loading before the native map has a size. A fit sent
 * then fails ("padding is greater than map's height or width") and the camera's
 * starting view stays, so the route is off screen or a dot. React's own layout
 * is not enough on its own: the native view is sized after it.
 *
 * Give `onLayout` to the view that sizes the map and `onFrame` to both of the
 * map's per-frame events (the whole-map events wait for every tile, which may be
 * never offline), and call `requestFit` when the style has loaded. Each request
 * runs once.
 */
export function useDeferredFit() {
  const size = useRef<MapSize | undefined>(undefined);
  const drawn = useRef(false);
  const pending = useRef<{ padding: FitPadding; apply: () => void } | undefined>(undefined);
  const fallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback(() => {
    const next = pending.current;
    if (!next || !drawn.current || !hasRoomFor(size.current, next.padding)) return;
    pending.current = undefined;
    clearTimeout(fallback.current);
    next.apply();
  }, []);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      size.current = event.nativeEvent.layout;
      flush();
    },
    [flush]
  );
  const onFrame = useCallback(() => {
    drawn.current = true;
    flush();
  }, [flush]);
  const requestFit = useCallback(
    (padding: FitPadding, apply: () => void) => {
      // A newly loaded style may belong to a new native map, which has drawn nothing.
      drawn.current = false;
      pending.current = { padding, apply };
      clearTimeout(fallback.current);
      fallback.current = setTimeout(onFrame, FIT_FALLBACK_MS);
    },
    [onFrame]
  );
  useEffect(() => () => clearTimeout(fallback.current), []);
  return { onLayout, onFrame, requestFit };
}
