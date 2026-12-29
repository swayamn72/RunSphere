import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { BackHandler, PanResponder, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue
} from 'react-native-reanimated';
import { springs } from '@runsphere/ui';
import { followDrag } from '../components/drag-model';
import { GlowBackdrop } from '../components/GlowBackdrop';
import { SurfaceScope, useAppTheme } from '../theme/theme';
import {
  OPEN_SPRING,
  radiusAt,
  rectAt,
  shouldCloseOnDrag,
  startsCloseDrag,
  transitionFrom,
  type OpenRun,
  type Rect
} from './run-detail-model';

/**
 * The run detail overlay (M9 9.16–9.17). It sits above the tabs and the tab
 * bar, so opening a run doesn't change tab or lose your place in a list;
 * Android Back or a swipe down closes it and you are where you were.
 *
 * Opening grows the tapped card into the full screen (position, size and
 * corner radius, on a spring that never overshoots); closing measures the card
 * again, since the list may have moved, and shrinks back into it. A card that
 * is off screen, or couldn't be measured, rises from and falls back below the
 * screen. With reduce motion on, the detail only fades.
 *
 * Dragging the header down moves the detail with your finger; let go early and
 * it settles back, past the threshold and it closes from where it is. Dragging
 * back above where it started stretches a little and springs back (tip 4 in
 * docs/plans/motion-and-feel.md).
 *
 * Screens open a run with `useOpenRun()`. Outside a provider it returns
 * undefined, and run cards simply aren't tappable.
 */

const OpenRunContext = createContext<((run: OpenRun) => void) | undefined>(undefined);

export const useOpenRun = () => useContext(OpenRunContext);

export interface RunDetailSlotProps {
  run: OpenRun;
  close: () => void;
  /** Spread on the part of the detail you drag down to close (the header). */
  dragHandlers: ReturnType<typeof PanResponder.create>['panHandlers'];
  /** 0 while still the card, 1 at full screen; cross-fades the thumbnail into the map. */
  progress: SharedValue<number>;
  reduceMotion: boolean;
}

export function RunDetailProvider({
  children,
  renderDetail,
  onOpenChange
}: {
  children: ReactNode;
  renderDetail: (props: RunDetailSlotProps) => ReactNode;
  /**
   * Told when a run opens or closes, so the host can hide the screen under it
   * from TalkBack: Android ignores accessibilityViewIsModal (found on a phone).
   */
  onOpenChange?: (open: boolean) => void;
}) {
  const { tokens, reduceMotion } = useAppTheme();
  const { width, height } = useWindowDimensions();
  const [run, setRun] = useState<OpenRun>();
  const progress = useSharedValue(0);
  /** How far the header has been dragged, in dp (down is positive). */
  const dragY = useSharedValue(0);
  const from = useSharedValue<Rect>({ x: 0, y: height, width, height });
  const closing = useRef(false);
  const screen = useMemo(() => ({ x: 0, y: 0, width, height }), [width, height]);

  const open = useCallback(
    (next: OpenRun) => {
      closing.current = false;
      from.value = transitionFrom(next.origin, screen);
      progress.value = 0;
      dragY.value = 0;
      setRun(next);
      progress.value = reduceMotion ? withTiming(1, { duration: 180 }) : withSpring(1, OPEN_SPRING);
    },
    [from, progress, dragY, reduceMotion, screen]
  );

  const finishClose = useCallback(() => {
    closing.current = false;
    setRun(undefined);
  }, []);

  const close = useCallback(() => {
    if (!run || closing.current) return;
    closing.current = true;
    const shrink = (origin: Rect | undefined) => {
      from.value = transitionFrom(origin, screen);
      const leave = { duration: reduceMotion ? 150 : 280, easing: Easing.out(Easing.cubic) };
      // A drag in progress travels home with the shrink instead of jumping.
      dragY.value = withTiming(0, leave);
      progress.value = withTiming(0, leave, (finished) => {
        if (finished) runOnJS(finishClose)();
      });
    };
    const measure = run.measureOrigin;
    if (!measure || reduceMotion) shrink(run.origin);
    else
      void measure()
        .catch(() => undefined)
        .then(shrink);
  }, [run, from, progress, dragY, reduceMotion, screen, finishClose]);

  useEffect(() => {
    onOpenChange?.(Boolean(run));
  }, [run, onOpenChange]);

  useEffect(() => {
    if (!run) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => listener.remove();
  }, [run, close]);

  const closeRef = useRef(close);
  closeRef.current = close;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => startsCloseDrag(gesture.dy, gesture.dx),
        onPanResponderMove: (_event, gesture) => {
          dragY.value = followDrag(gesture.dy, reduceMotionRef.current);
        },
        onPanResponderRelease: (_event, gesture) => {
          if (shouldCloseOnDrag(gesture.dy, gesture.vy)) closeRef.current();
          else dragY.value = withSpring(0, springs.settle);
        },
        onPanResponderTerminate: () => {
          dragY.value = withSpring(0, springs.settle);
        }
      }),
    [dragY]
  );

  const frame = useAnimatedStyle(() => {
    if (reduceMotion)
      return {
        left: 0,
        top: 0,
        width,
        height,
        borderRadius: 0,
        opacity: progress.value,
        transform: [{ translateY: dragY.value }]
      };
    const rect = rectAt(from.value, { x: 0, y: 0, width, height }, progress.value);
    return {
      left: rect.x,
      top: rect.y,
      width: rect.width,
      height: rect.height,
      borderRadius: radiusAt(progress.value),
      opacity: 1,
      transform: [{ translateY: dragY.value }]
    };
  });

  return (
    <OpenRunContext.Provider value={open}>
      {children}
      {run ? (
        <Animated.View
          style={[
            { position: 'absolute', overflow: 'hidden', backgroundColor: tokens.background.canvas },
            frame
          ]}
          accessibilityViewIsModal
        >
          <GlowBackdrop />
          <SurfaceScope glass>
            {renderDetail({ run, close, dragHandlers: drag.panHandlers, progress, reduceMotion })}
          </SurfaceScope>
        </Animated.View>
      ) : null}
    </OpenRunContext.Provider>
  );
}
