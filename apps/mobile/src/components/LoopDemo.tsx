import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { radius } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import {
  LOOP_END,
  LOOP_MAP,
  LOOP_POINTS,
  LOOP_START,
  LOOP_STREETS,
  claimedCells,
  closesLoop,
  dragDot,
  isTap,
  pathThrough,
  type Point
} from '../screens/welcome-model';

const TOUCH = 64;

/**
 * A practice loop: drag the dot back to the start, or tap it, and the ground
 * inside fills in. A drawing with no real streets or claims in it.
 */
export function LoopDemo({
  closed,
  onClose,
  onDragging
}: {
  closed: boolean;
  onClose: () => void;
  /**
   * True from touch to release. The page holds still meanwhile: Android's
   * scroll view otherwise takes the same finger and slides under the dot.
   */
  onDragging?: ((dragging: boolean) => void) | undefined;
}) {
  const { tokens } = useAppTheme();
  const [width, setWidth] = useState(0);
  const [dot, setDot] = useState<Point>(LOOP_END);
  const scale = width / LOOP_MAP.width || 1;
  const cells = useMemo(claimedCells, []);

  // The responder is made once, so it reads what changes through a ref.
  const live = useRef({ scale, closed, onClose, onDragging });
  useEffect(() => {
    live.current = { scale, closed, onClose, onDragging };
  });
  const finish = () => {
    if (live.current.closed) return;
    live.current.closed = true;
    setDot(LOOP_END);
    live.current.onClose();
  };
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !live.current.closed,
      onPanResponderGrant: () => live.current.onDragging?.(true),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_event, { dx, dy }) => {
        if (live.current.closed) return;
        const next = dragDot(dx, dy, live.current.scale);
        setDot(next);
        if (closesLoop(next)) finish();
      },
      onPanResponderRelease: (_event, { dx, dy }) => {
        live.current.onDragging?.(false);
        if (isTap(dx, dy)) finish();
        setDot(LOOP_END);
      },
      onPanResponderTerminate: () => {
        live.current.onDragging?.(false);
        setDot(LOOP_END);
      }
    })
  );

  // Closing the loop unmounts the touch area, so its release may never arrive.
  useEffect(() => {
    if (closed) live.current.onDragging?.(false);
    return () => live.current.onDragging?.(false);
  }, [closed]);

  const run = pathThrough(LOOP_POINTS);
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[
        styles.map,
        { backgroundColor: tokens.background.surfaceInset, borderColor: tokens.border.subtle }
      ]}
    >
      <Svg
        accessible={false}
        width="100%"
        height="100%"
        viewBox={`0 0 ${LOOP_MAP.width} ${LOOP_MAP.height}`}
      >
        <Rect width={LOOP_MAP.width} height={LOOP_MAP.height} fill="none" />
        <Path
          d={LOOP_STREETS}
          fill="none"
          stroke={tokens.background.surfaceRaised}
          strokeWidth={8}
        />
        {closed && <Path d={`${run}Z`} fill={tokens.brand.lime} />}
        {closed &&
          cells.map((cell) => (
            <Path
              key={cell}
              d={cell}
              fill="none"
              stroke={tokens.text.onSelected}
              strokeOpacity={0.3}
              strokeWidth={1.5}
            />
          ))}
        <Path
          d={closed ? `${run}Z` : run}
          fill="none"
          stroke={tokens.text.accent}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={7}
        />
        {!closed && (
          <>
            <Path
              d={pathThrough([LOOP_END, dot])}
              fill="none"
              stroke={tokens.text.accent}
              strokeLinecap="round"
              strokeWidth={7}
            />
            <Path
              d={pathThrough([dot, LOOP_START])}
              fill="none"
              stroke={tokens.text.accent}
              strokeDasharray="7 9"
              strokeOpacity={0.6}
              strokeWidth={4}
            />
            <Circle
              cx={LOOP_START.x}
              cy={LOOP_START.y}
              r={9}
              fill={tokens.background.surfaceRaised}
              stroke={tokens.text.primary}
              strokeWidth={4}
            />
            <Circle
              cx={dot.x}
              cy={dot.y}
              r={14}
              fill={tokens.brand.lime}
              stroke={tokens.text.accent}
              strokeWidth={4}
            />
          </>
        )}
      </Svg>
      {!closed && (
        <View
          {...responder.panHandlers}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Close the loop"
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={finish}
          style={[
            styles.touch,
            // Stays put while dragging: moving the touched view would shift the gesture.
            { left: LOOP_END.x * scale - TOUCH / 2, top: LOOP_END.y * scale - TOUCH / 2 }
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  map: {
    aspectRatio: LOOP_MAP.width / LOOP_MAP.height,
    borderRadius: radius.sheet,
    borderWidth: 1,
    overflow: 'hidden',
    width: '100%'
  },
  touch: { height: TOUCH, position: 'absolute', width: TOUCH }
});
