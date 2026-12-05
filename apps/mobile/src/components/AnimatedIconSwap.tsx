import { View } from 'react-native';
import Animated, { LayoutAnimationConfig, withTiming } from 'react-native-reanimated';
import { motion } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { Icon } from './Icon';
import type { IconName } from './lucide-icons';

const ICON_SWAP_MS = motion.base;
const FROM_SCALE = 0.6;

/** The new icon grows in from smaller as it fades up. */
const iconIn = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: FROM_SCALE }] },
    animations: {
      opacity: withTiming(1, { duration: ICON_SWAP_MS }),
      transform: [{ scale: withTiming(1, { duration: ICON_SWAP_MS }) }]
    }
  };
};

/** The old icon shrinks away as it fades, under the new one. */
const iconOut = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, { duration: ICON_SWAP_MS }),
      transform: [{ scale: withTiming(FROM_SCALE, { duration: ICON_SWAP_MS }) }]
    }
  };
};

/**
 * An icon that crossfades with a little scale when `name` changes, instead of
 * a hard swap (docs/plans/motion-and-feel.md, tip 3). Blur is left out: it is
 * costly on Android and adds little at icon size. The first icon appears
 * without animating, and with reduce motion on every change is instant.
 *
 * Not for things you tap all the time, like the tab bar (tip 7): those stay
 * instant.
 */
export function AnimatedIconSwap({
  name,
  color,
  size = 22
}: {
  name: IconName;
  color: string;
  size?: number;
}) {
  const { reduceMotion } = useAppTheme();
  if (reduceMotion) return <Icon name={name} color={color} size={size} />;
  return (
    <View style={{ width: size, height: size }}>
      <LayoutAnimationConfig skipEntering>
        <Animated.View
          key={name}
          entering={iconIn}
          exiting={iconOut}
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <Icon name={name} color={color} size={size} />
        </Animated.View>
      </LayoutAnimationConfig>
    </View>
  );
}
