import type { ReactNode } from 'react';
import { Pressable, type AccessibilityState, type StyleProp, type ViewStyle } from 'react-native';
import { useAppTheme } from '../theme/theme';
import { FloatingSurface } from './FloatingSurface';

/** A 48 dp round or square button over a map. */
export function FloatingButton({
  label,
  onPress,
  children,
  disabled = false,
  state,
  style
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
  disabled?: boolean;
  state?: AccessibilityState;
  style?: StyleProp<ViewStyle>;
}) {
  const { tokens } = useAppTheme();
  return (
    <FloatingSurface style={[{ height: 48, width: 48 }, disabled && { opacity: 0.5 }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ ...state, disabled }}
        android_ripple={{ color: tokens.scrim.subtle }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          alignItems: 'center',
          flex: 1,
          justifyContent: 'center',
          opacity: pressed ? 0.7 : 1
        })}
      >
        {children}
      </Pressable>
    </FloatingSurface>
  );
}
