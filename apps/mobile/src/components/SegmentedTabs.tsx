import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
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

interface Tab<Key extends string> {
  key: Key;
  label: string;
  accessibilityLabel?: string;
}

/** Selection and data change on tap. Only the background travels between tabs. */
export function SegmentedTabs<Key extends string>({
  tabs,
  selected,
  onChange
}: {
  tabs: readonly Tab<Key>[];
  selected: Key;
  onChange: (key: Key) => void;
}) {
  const { tokens, reduceMotion } = useAppTheme();
  const [width, setWidth] = useState(0);
  const index = tabs.findIndex((tab) => tab.key === selected);
  const position = useSharedValue(index);
  const cellWidth = width / tabs.length;
  useEffect(() => {
    position.value = reduceMotion
      ? index
      : withTiming(index, { duration: motion.base, easing: Easing.out(Easing.cubic) });
  }, [index, position, reduceMotion]);
  const glide = useAnimatedStyle(() => ({
    transform: [{ translateX: position.value * cellWidth }]
  }));
  const sliding = !reduceMotion && cellWidth > 0;

  return (
    <View
      accessibilityRole="tablist"
      style={{
        backgroundColor: tokens.background.surfaceInset,
        borderRadius: radius.card,
        padding: space.xs
      }}
    >
      <View
        style={{ flexDirection: 'row' }}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {sliding && (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                width: cellWidth,
                borderRadius: radius.control,
                backgroundColor: tokens.action.selected
              },
              glide
            ]}
          />
        )}
        {tabs.map((tab) => {
          const active = tab.key === selected;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={tab.accessibilityLabel ?? tab.label}
              onPress={() => {
                if (!active) haptic('select');
                onChange(tab.key);
              }}
              style={{
                alignItems: 'center',
                justifyContent: 'center',
                flex: 1,
                minHeight: 44,
                paddingHorizontal: space.xs,
                borderRadius: radius.control,
                backgroundColor: active && !sliding ? tokens.action.selected : 'transparent'
              }}
            >
              <Text
                style={{
                  color: active ? tokens.text.onSelected : tokens.text.secondary,
                  fontSize: 13,
                  fontWeight: '700',
                  textAlign: 'center'
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
