import { View } from 'react-native';
import { Pressable } from './Pressable';
import { useAppStyles } from './styles';
import { NavigationIcon } from './NavigationIcon';
import { useAppTheme } from '../theme/theme';
import { slopFor } from './touch';

export function SettingsButton({ onPress }: { onPress: () => void }) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Settings"
      hitSlop={slopFor(40)}
      onPress={onPress}
    >
      {({ pressed }) => (
        <View style={[styles.headerButton, pressed && styles.buttonPressed]}>
          <NavigationIcon name="settings" color={tokens.text.primary} />
        </View>
      )}
    </Pressable>
  );
}
