import { StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { space } from '@runsphere/ui';
import { Icon } from '../components/Icon';
import { SettingsGroup } from '../components/primitives';
import { Text } from '../components/Text';
import { haptic } from '../haptics';
import { colourThemes, colourThemeSpecs } from '../theme/colour-themes';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';
import { colourThemeLabels } from './appearance-model';

/** The colour themes as swatches. Applies at once and is remembered on this device. */
export function ColourThemePicker() {
  const { tokens, colourTheme, setColourTheme } = useAppTheme();
  const { hero } = useGlass();
  return (
    <SettingsGroup title="Colour">
      <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={styles.grid}>
        {colourThemes.map((theme) => {
          const checked = theme === colourTheme;
          const label = colourThemeLabels[theme];
          return (
            <Pressable
              key={theme}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked }}
              onPress={() => {
                if (!checked) haptic('select');
                setColourTheme(theme);
              }}
              style={({ pressed }) => [styles.option, pressed && styles.pressed]}
            >
              <View
                style={[
                  styles.ring,
                  { borderColor: checked ? tokens.text.primary : 'transparent' }
                ]}
              >
                <View style={styles.swatch}>
                  <Svg width="100%" height="100%" accessible={false}>
                    <Defs>
                      <LinearGradient id={`swatch-${theme}`} x1="0" y1="0" x2="1" y2="1">
                        {colourThemeSpecs[theme].hero.map((color, index) => (
                          <Stop key={color} offset={index / 2} stopColor={color} />
                        ))}
                      </LinearGradient>
                    </Defs>
                    <Rect width="100%" height="100%" fill={`url(#swatch-${theme})`} />
                  </Svg>
                  {checked && (
                    <View style={styles.check}>
                      <Icon name="check" color={hero.ink} size={24} />
                    </View>
                  )}
                </View>
              </View>
              <Text
                style={[
                  styles.label,
                  { color: checked ? tokens.text.primary : tokens.text.secondary }
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SettingsGroup>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingBottom: space.lg,
    paddingTop: space.sm,
    rowGap: space.md
  },
  option: { alignItems: 'center', gap: space.xs, width: '33.33%' },
  ring: { borderRadius: 34, borderWidth: 2, padding: space.xs },
  swatch: { borderRadius: 28, height: 56, overflow: 'hidden', width: 56 },
  check: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0
  },
  label: { fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.8 }
});
