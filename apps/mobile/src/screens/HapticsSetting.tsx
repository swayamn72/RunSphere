import { View } from 'react-native';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import { setHapticsEnabled, useHapticsEnabled } from '../haptics';

/**
 * The phone's small taps on a save, a claim and ending a run. On by default;
 * Android also respects the phone's own touch feedback switch.
 */
export function HapticsSetting() {
  const styles = useAppStyles();
  const enabled = useHapticsEnabled();
  return (
    <SettingsGroup title="Touch feedback">
      <View style={styles.setting}>
        <View style={styles.flexCopy}>
          <Text style={styles.rowTitle}>Vibration</Text>
          <Text style={styles.rowDetail}>
            When you save, claim turf, finish a run or change a choice.
          </Text>
        </View>
        <ToggleSwitch
          accessibilityLabel="Vibration"
          onValueChange={setHapticsEnabled}
          value={enabled}
        />
      </View>
    </SettingsGroup>
  );
}
