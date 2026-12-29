import { View } from 'react-native';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { useAppStyles } from '../components/styles';
import { SettingsGroup } from '../components/primitives';
import { useAppTheme } from '../theme/theme';
import { APPEARANCE_OPTIONS } from './appearance-model';

const OPTIONS = APPEARANCE_OPTIONS.map(({ value, label }) => ({ key: value, label }));

/** Light, Dark or Match phone. Applies at once and is remembered on this device. */
export function AppearanceSettings() {
  const styles = useAppStyles();
  const { preference, setPreference } = useAppTheme();
  return (
    <SettingsGroup title="Appearance">
      <View style={styles.appearanceBody}>
        <SegmentedChoice
          label="Appearance"
          options={OPTIONS}
          selected={preference}
          onChange={setPreference}
        />
      </View>
    </SettingsGroup>
  );
}
