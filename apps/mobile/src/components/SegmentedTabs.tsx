import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated';
import { motion, radius, space } from '@runsphere/ui';
import { haptic } from '../haptics';
import { useAppTheme } from '../theme/theme';
import { Text } from './Text';
import { slopFor } from './touch';

const COMPACT_HEIGHT = 36;

interface Segment<Key extends string | number> {
  key: Key;
  label: string;
  accessibilityLabel?: string;
}

/** Switches between views of one screen. */
export function SegmentedTabs<Key extends string>({
  tabs,
  selected,
  onChange
}: {
  tabs: readonly Segment<Key>[];
  selected: Key;
  onChange: (key: Key) => void;
}) {
  return <Segments segments={tabs} selected={selected} onChange={onChange} />;
}

/**
 * One choice out of a few short ones, all in view: a setting, a period. For a
 * long list use `ChoiceSheet`. Nothing is highlighted while `selected` is
 * still loading.
 */
export function SegmentedChoice<Key extends string | number>({
  label,
  options,
  selected,
  onChange,
  fit = false,
  compact = false,
  disabled = false
}: {
  /** What is being chosen, for screen readers. */
  label: string;
  options: readonly Segment<Key>[];
  selected: Key | undefined;
  onChange: (key: Key) => void;
  /** Size each segment to its words, so a long one stays on one line. */
  fit?: boolean;
  /** Short enough to sit beside a heading. The touch area stays 44 dp. */
  compact?: boolean;
  /** Holds the choice still, such as while it saves. */
  disabled?: boolean;
}) {
  return (
    <Segments
      segments={options}
      selected={selected}
      onChange={onChange}
      choiceLabel={label}
      fit={fit || compact}
      compact={compact}
      disabled={disabled}
    />
  );
}

/** Selection and data change on tap. Only the background travels between segments. */
function Segments<Key extends string | number>({
  segments,
  selected,
  onChange,
  choiceLabel,
  fit = false,
  compact = false,
  disabled = false
}: {
  segments: readonly Segment<Key>[];
  selected: Key | undefined;
  onChange: (key: Key) => void;
  choiceLabel?: string;
  fit?: boolean;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { tokens, reduceMotion } = useAppTheme();
  const [cells, setCells] = useState<Readonly<Record<string, { x: number; width: number }>>>({});
  const cell = selected === undefined ? undefined : cells[String(selected)];
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  // Until the thumb is under the selected segment, that segment paints its own
  // background. The first placement must not slide in from the left edge.
  const [placed, setPlaced] = useState(false);
  const placedRef = useRef(false);
  const cellX = cell?.x;
  const cellWidth = cell?.width;
  useEffect(() => {
    if (cellX === undefined || cellWidth === undefined || reduceMotion) {
      placedRef.current = false;
      setPlaced(false);
      return;
    }
    const timing = { duration: motion.base, easing: Easing.out(Easing.cubic) };
    x.value = placedRef.current ? withTiming(cellX, timing) : cellX;
    width.value = placedRef.current ? withTiming(cellWidth, timing) : cellWidth;
    placedRef.current = true;
    setPlaced(true);
  }, [cellX, cellWidth, reduceMotion, x, width]);
  const glide = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
    width: width.value
  }));
  const choice = choiceLabel !== undefined;

  return (
    <View
      accessibilityRole={choice ? 'radiogroup' : 'tablist'}
      accessibilityLabel={choiceLabel}
      style={{
        backgroundColor: tokens.background.surfaceInset,
        borderRadius: radius.pill,
        padding: space.xs
      }}
    >
      <View style={{ flexDirection: 'row' }}>
        {placed && (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                borderRadius: radius.pill,
                backgroundColor: tokens.action.selected
              },
              glide
            ]}
          />
        )}
        {segments.map((segment) => {
          const active = segment.key === selected;
          return (
            <Pressable
              key={segment.key}
              accessibilityRole={choice ? 'radio' : 'tab'}
              accessibilityState={{
                ...(choice ? { checked: active } : { selected: active }),
                ...(disabled ? { disabled } : {})
              }}
              disabled={disabled}
              accessibilityLabel={segment.accessibilityLabel ?? segment.label}
              hitSlop={
                compact ? { top: slopFor(COMPACT_HEIGHT), bottom: slopFor(COMPACT_HEIGHT) } : 0
              }
              onLayout={({ nativeEvent: { layout } }) =>
                setCells((current) => {
                  const known = current[String(segment.key)];
                  if (known?.x === layout.x && known.width === layout.width) return current;
                  return { ...current, [segment.key]: { x: layout.x, width: layout.width } };
                })
              }
              onPress={() => {
                if (active) return;
                haptic('select');
                onChange(segment.key);
              }}
              style={({ pressed }) => ({
                alignItems: 'center',
                justifyContent: 'center',
                flexGrow: 1,
                flexShrink: 1,
                flexBasis: fit ? 'auto' : 0,
                minHeight: compact ? COMPACT_HEIGHT : 44,
                paddingHorizontal: fit ? space.md : space.xs,
                borderRadius: radius.pill,
                backgroundColor: active && !placed ? tokens.action.selected : 'transparent',
                opacity: pressed && !active ? 0.6 : 1
              })}
            >
              <Text
                {...(fit ? { numberOfLines: 1 } : {})}
                style={{
                  color: active ? tokens.text.onSelected : tokens.text.secondary,
                  fontSize: 13,
                  fontWeight: '600',
                  textAlign: 'center'
                }}
              >
                {segment.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
