import { radius } from '@runsphere/ui';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { GOOGLE_BUTTON_LABEL } from '../google-sign-in-model';
import { appleLogoButton, appleLogoPath, appleLogoViewBox } from '../theme/apple-brand';
import {
  googleButtonColours,
  googleButtonSpacing,
  googleLogoPaths,
  googleLogoViewBox
} from '../theme/google-brand';
import { useAppTheme } from '../theme/theme';
import { Pressable } from './Pressable';

export const PROVIDER_LOGO_SIZE = 56;
/** Google draws its G at 20 in a 40 button, and asks for that ratio at any size. */
const GOOGLE_LOGO = (PROVIDER_LOGO_SIZE * googleButtonSpacing.logo) / 40;

/**
 * Apple's or Google's logo in a circle, for when both are on offer. The two are
 * the same size and both white, so neither stands out (Apple and Google each
 * ask for equal prominence), and neither takes the runner's colour theme:
 * their rules fix these colours. On its own, a provider gets its full button.
 */
export function ProviderLogoButton({
  provider,
  onPress,
  disabled = false
}: {
  provider: 'apple' | 'google';
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colorScheme } = useAppTheme();
  const apple = provider === 'apple';
  const { fill, stroke } = googleButtonColours.light;
  // Apple doesn't want its outlined style on a dark screen.
  const outlined = !apple || colorScheme === 'light';
  return (
    <Pressable
      accessibilityLabel={apple ? 'Continue with Apple' : GOOGLE_BUTTON_LABEL}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, (pressed || disabled) && styles.dimmed]}
      testID={`${provider}-logo-button`}
    >
      <View
        style={[
          styles.circle,
          { backgroundColor: apple ? appleLogoButton.fill : fill },
          outlined && { borderColor: stroke, borderWidth: 1 }
        ]}
      />
      {apple ? (
        <Svg height={PROVIDER_LOGO_SIZE} viewBox={appleLogoViewBox} width={PROVIDER_LOGO_SIZE}>
          <Path d={appleLogoPath} fill={appleLogoButton.logo} />
        </Svg>
      ) : (
        <Svg height={GOOGLE_LOGO} viewBox={googleLogoViewBox} width={GOOGLE_LOGO}>
          {googleLogoPaths.map((path) => (
            <Path d={path.d} fill={path.fill} key={path.fill} />
          ))}
        </Svg>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    height: PROVIDER_LOGO_SIZE,
    justifyContent: 'center',
    width: PROVIDER_LOGO_SIZE
  },
  circle: {
    borderRadius: radius.pill,
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0
  },
  dimmed: { opacity: 0.72 }
});
