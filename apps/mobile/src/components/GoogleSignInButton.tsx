import { radius } from '@runsphere/ui';
import { Platform, StyleSheet, View } from 'react-native';
import { Pressable } from './Pressable';
import Svg, { Path } from 'react-native-svg';
import { GOOGLE_BUTTON_LABEL } from '../google-sign-in-model';
import {
  googleButtonColours,
  googleButtonSpacing,
  googleLogoPaths,
  googleLogoViewBox
} from '../theme/google-brand';
import { useAppTheme } from '../theme/theme';
import { Text } from './Text';

/**
 * "Continue with Google", drawn to Google's sign-in branding guidelines
 * (ADR-0018): the unmodified multicolour G at its standard size, Google's fill,
 * outline and label colours for the current theme, Google's own spacing, and a
 * medium 14/20 label. Google asks for Google Sans; Android's own Roboto Medium
 * stands in, since Google Sans is not bundled with the app (Inter, the app's
 * face, would put TURFR's type on Google's mark).
 */
export function GoogleSignInButton({
  onPress,
  disabled = false,
  white = false
}: {
  onPress: () => void;
  disabled?: boolean;
  /** Google's light button on a dark screen too, to match Apple's white one beside it. */
  white?: boolean;
}) {
  const { colorScheme } = useAppTheme();
  const colours = googleButtonColours[colorScheme === 'dark' && !white ? 'dark' : 'light'];
  return (
    <Pressable
      accessibilityLabel={GOOGLE_BUTTON_LABEL}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: colours.fill,
          borderColor: colours.stroke ?? colours.fill,
          opacity: pressed || disabled ? 0.72 : 1
        }
      ]}
      testID="google-sign-in-button"
    >
      <View style={styles.content}>
        <Svg
          height={googleButtonSpacing.logo}
          viewBox={googleLogoViewBox}
          width={googleButtonSpacing.logo}
        >
          {googleLogoPaths.map((path) => (
            <Path d={path.d} fill={path.fill} key={path.fill} />
          ))}
        </Svg>
        <Text style={[styles.label, { color: colours.label }]}>{GOOGLE_BUTTON_LABEL}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // A pill at the height of the app's other full-width buttons, so it sits
  // with the same weight beside them (Google asks for equal prominence).
  button: {
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 50,
    paddingLeft: googleButtonSpacing.start,
    paddingRight: googleButtonSpacing.end
  },
  content: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: googleButtonSpacing.logoGap,
    justifyContent: 'center'
  },
  label: {
    fontFamily: Platform.OS === 'android' ? 'sans-serif-medium' : undefined,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20
  }
});
