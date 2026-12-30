import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { Pressable } from './Pressable';
import { radius, space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { HeroFill } from './HeroFill';
import { NavigationIcon } from './NavigationIcon';
import { Text } from './Text';

/**
 * The gradient button in the runner's colour theme, kept for setting off, sign-up and
 * claiming (ADR-0025, ADR-0026). Everything else uses `PrimaryButton`.
 */
export function GoButton({
  label,
  onPress,
  icon,
  accessibilityLabel = label,
  disabled = false
}: {
  label: string;
  onPress: () => void;
  icon?: ComponentProps<typeof NavigationIcon>['name'];
  accessibilityLabel?: string;
  disabled?: boolean;
}) {
  const { tokens } = useAppTheme();
  const ink = disabled ? tokens.text.secondary : tokens.text.onSelected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      android_ripple={{ color: tokens.scrim.subtle }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: disabled ? tokens.background.surfaceInset : tokens.brand.lime },
        pressed && styles.pressed
      ]}
    >
      {!disabled && <HeroFill />}
      {icon && <NavigationIcon name={icon} color={ink} size={26} />}
      <Text style={[styles.label, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space.md,
    justifyContent: 'center',
    minHeight: 56,
    overflow: 'hidden',
    paddingHorizontal: space.lg,
    paddingVertical: space.md
  },
  label: { flexShrink: 1, fontSize: 20, fontWeight: '700', textAlign: 'center' },
  pressed: { opacity: 0.8 }
});
