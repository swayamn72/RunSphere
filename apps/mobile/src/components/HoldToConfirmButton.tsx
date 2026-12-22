import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated';
import { motion } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { useAppStyles } from './styles';
import { Text } from './Text';
import { haptic } from '../haptics';

/** Long enough that a stray tap or a pocket bump can't end a run. */
export const HOLD_TO_CONFIRM_MS = 600;
const HINT_MS = 2500;

/**
 * A danger button that acts only when held (docs/plans/motion-and-feel.md,
 * tip 8). A fill grows across it while you hold; let go early and it drains
 * away and a short hint says to hold. Made for "End run", which used to end a
 * run on a single, easily mistaken tap. TalkBack users get the same action
 * from double-tap-and-hold or the actions menu.
 */
export function HoldToConfirmButton({
  label,
  hint,
  onConfirm,
  holdMs = HOLD_TO_CONFIRM_MS,
  tone = 'danger',
  minHeight
}: {
  label: string;
  /** Shown after a tap that was too short, e.g. "Hold to end your run". */
  hint: string;
  onConfirm: () => void;
  holdMs?: number;
  /**
   * `neutral` for a hold that isn't destructive, such as unlocking the live
   * run's controls: the plain button look, with an accent fill.
   */
  tone?: 'danger' | 'neutral';
  minHeight?: number;
}) {
  const styles = useAppStyles();
  const { reduceMotion } = useAppTheme();
  const fill = useSharedValue(0);
  const confirmed = useRef(false);
  const [showHint, setShowHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hintTimer.current), []);

  const confirm = () => {
    if (confirmed.current) return;
    confirmed.current = true;
    setShowHint(false);
    haptic('commit');
    onConfirm();
  };
  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityActions={[{ name: 'longpress', label }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'longpress') confirm();
        }}
        delayLongPress={holdMs}
        onPressIn={() => {
          confirmed.current = false;
          fill.value = reduceMotion
            ? 0
            : withTiming(1, { duration: holdMs, easing: Easing.linear });
        }}
        onPressOut={() => {
          if (confirmed.current) return;
          cancelAnimation(fill);
          fill.value = withTiming(0, { duration: motion.fast });
        }}
        onLongPress={confirm}
        onPress={() => {
          // Released before the hold finished: say how, briefly.
          setShowHint(true);
          clearTimeout(hintTimer.current);
          hintTimer.current = setTimeout(() => setShowHint(false), HINT_MS);
        }}
        style={({ pressed }) => [
          tone === 'danger' ? styles.dangerButton : styles.secondaryButton,
          styles.holdButton,
          minHeight !== undefined && { minHeight },
          pressed && tone === 'danger' && styles.buttonPressed
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[tone === 'danger' ? styles.holdFill : styles.holdFillNeutral, fillStyle]}
        />
        <Text style={tone === 'danger' ? styles.dangerText : styles.secondaryText}>{label}</Text>
      </Pressable>
      {showHint ? (
        <Text accessibilityLiveRegion="polite" style={styles.holdHint}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
