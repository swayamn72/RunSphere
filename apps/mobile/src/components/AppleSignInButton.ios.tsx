import * as AppleAuthentication from 'expo-apple-authentication';
import { StyleSheet, View } from 'react-native';
import { useAppTheme } from '../theme/theme';
import type { AppleSignInButtonProps } from './AppleSignInButton';

const HEIGHT = 50;

/**
 * "Continue with Apple", drawn by iOS itself (ADR-0032), so its logo, wording,
 * language and VoiceOver label are always the ones Apple approves. The same
 * height and shape as Google's button, since Apple asks for equal prominence;
 * white on dark and black on light, as its guidelines pair them.
 */
export function AppleSignInButton({ onPress, disabled = false }: AppleSignInButtonProps) {
  const { colorScheme } = useAppTheme();
  return (
    <View pointerEvents={disabled ? 'none' : 'auto'} style={disabled && styles.disabled}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonStyle={
          colorScheme === 'dark'
            ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
            : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
        }
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        cornerRadius={HEIGHT / 2}
        onPress={() => {
          if (!disabled) onPress();
        }}
        style={styles.button}
        testID="apple-sign-in-button"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  button: { height: HEIGHT, width: '100%' },
  disabled: { opacity: 0.72 }
});
