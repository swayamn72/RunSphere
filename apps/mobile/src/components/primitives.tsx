import type React from 'react';
import { useEffect } from 'react';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { motion, springs } from '@runsphere/ui';
import { Text } from './Text';
import { useAppStyles } from './styles';
import { Chevron } from './Chevron';
import { Icon } from './Icon';
import type { IconName } from './lucide-icons';
import { AnimatedIconSwap } from './AnimatedIconSwap';
import { useAppTheme } from '../theme/theme';
import { slopFor } from './touch';
import { haptic } from '../haptics';

export function StepHeader({ step, onBack }: { step: string; onBack: () => void }) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  return (
    <View style={styles.stepHeader}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={onBack}
        hitSlop={slopFor(40)}
        style={styles.backButton}
      >
        <Chevron direction="back" color={tokens.text.primary} />
      </Pressable>
      <Text style={styles.stepText}>{step}</Text>
      <View style={styles.backSpacer} />
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
  confirmed = false,
  confirmedLabel = 'Saved',
  compact = false,
  outlined = false,
  destructive = false,
  displayLabel
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /**
   * Stable name for a button whose visible label changes while it works, so a
   * screen reader is not told the control was renamed mid-action.
   */
  accessibilityLabel?: string;
  /**
   * The action just worked (`useConfirm`): show a check and `confirmedLabel`,
   * and pulse once (docs/plans/motion-and-feel.md, tip 1). Only for actions
   * that keep you on the screen; never for starting or stopping a run.
   */
  confirmed?: boolean;
  confirmedLabel?: string;
  compact?: boolean;
  outlined?: boolean;
  /** Red words, on an outlined button only. */
  destructive?: boolean;
  displayLabel?: string;
}) {
  const styles = useAppStyles();
  const { tokens, reduceMotion } = useAppTheme();
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!confirmed) return;
    haptic('confirm');
    if (reduceMotion) return;
    scale.value = withSequence(
      withTiming(1.04, { duration: motion.fast }),
      withSpring(1, springs.pop)
    );
  }, [confirmed, reduceMotion, scale]);
  const pulse = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View style={pulse}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled }}
        android_ripple={{ color: tokens.scrim.subtle }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.primaryButton,
          compact && styles.connectionButton,
          compact && outlined && styles.connectionButtonOutlined,
          (pressed || disabled) && styles.buttonPressed,
          disabled && styles.buttonDisabled
        ]}
      >
        {!compact && <View style={styles.primaryArrow} />}
        <Text
          accessibilityLiveRegion={confirmed ? 'polite' : 'none'}
          style={[
            styles.primaryText,
            styles.primaryCenteredLabel,
            compact && styles.connectionButtonText,
            compact && outlined && styles.connectionButtonOutlinedText,
            compact && outlined && destructive && styles.destructive,
            disabled && { color: tokens.text.disabled }
          ]}
        >
          {confirmed ? confirmedLabel : (displayLabel ?? label)}
        </Text>
        {!compact && (
          <View style={styles.primaryArrow}>
            <AnimatedIconSwap
              name={confirmed ? 'check' : 'arrow-right'}
              color={disabled ? tokens.text.disabled : tokens.text.onAccent}
              size={20}
            />
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

export function Stat({
  label,
  value,
  suffix,
  detail
}: {
  label: string;
  value: string;
  suffix?: string;
  detail: string;
}) {
  const styles = useAppStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={styles.statValueLine}>
        <Text style={styles.statValue}>{value}</Text>
        {suffix && <Text style={styles.statSuffix}>{suffix}</Text>}
      </View>
      <Text style={styles.statDetail}>{detail}</Text>
    </View>
  );
}

/** A card of settings rows, with its name above it. A card whose rows speak for themselves has none. */
export function SettingsGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  const styles = useAppStyles();
  return (
    <View style={styles.settingsSection}>
      {title ? (
        <Text accessibilityRole="header" style={styles.settingsTitle}>
          {title}
        </Text>
      ) : null}
      <View style={styles.settingsGroup}>
        {/* Pulled down a pixel so the last row's divider sits under the card's
            own border instead of drawing a second line above it. */}
        <View style={{ marginBottom: -1 }}>{children}</View>
      </View>
    </View>
  );
}

/**
 * Header for a focused sub-screen reached from a tab. Shared so every
 * sub-screen has the same back affordance and the same 40dp target.
 */
export function BackHeader({
  label,
  onBack,
  prominent = false,
  compactTitle = false,
  trailing
}: {
  label: string;
  onBack: () => void;
  prominent?: boolean;
  compactTitle?: boolean;
  /** One action at the far end of a prominent header. */
  trailing?: React.ReactNode;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  return (
    <View style={[styles.stepHeader, prominent && styles.prominentBackHeader]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={onBack}
        hitSlop={slopFor(40)}
        style={styles.backButton}
      >
        <Chevron direction="back" color={tokens.text.primary} />
      </Pressable>
      <Text
        accessibilityRole="header"
        style={
          prominent
            ? compactTitle
              ? styles.safetyScreenTitle
              : styles.screenTitle
            : styles.stepText
        }
      >
        {label}
      </Text>
      {!prominent && <View style={styles.backSpacer} />}
      {prominent && trailing && <View style={styles.headerTrailing}>{trailing}</View>}
    </View>
  );
}

export function Setting({
  label,
  icon,
  value,
  onPress,
  destructive = false,
  disabled = false
}: {
  label: string;
  icon?: IconName;
  value?: string;
  onPress?: () => void;
  destructive?: boolean;
  disabled?: boolean;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      accessibilityLabel={value ? `${label}, ${value}` : label}
      onPress={onPress}
      android_ripple={{ color: tokens.scrim.subtle }}
      style={[styles.setting, disabled && styles.settingDisabled]}
    >
      {icon ? (
        <View style={styles.settingIcon}>
          <Icon
            name={icon}
            size={20}
            color={destructive ? tokens.status.error : tokens.text.accent}
          />
        </View>
      ) : null}
      <Text style={[styles.rowTitle, destructive && styles.destructive]}>{label}</Text>
      <View style={styles.settingTrail}>
        {value && (
          <Text style={[styles.settingValue, destructive && styles.destructive]}>{value}</Text>
        )}
        {onPress ? (
          <Chevron
            direction="forward"
            size={16}
            color={destructive ? tokens.status.error : tokens.text.secondary}
          />
        ) : null}
      </View>
    </Pressable>
  );
}
