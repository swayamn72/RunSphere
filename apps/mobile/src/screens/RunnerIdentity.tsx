import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import type { PublicProfile } from '@runsphere/contracts';
import { Text } from '../components/Text';
import { Icon } from '../components/Icon';
import { useAppTheme } from '../theme/theme';
import { useAppStyles } from '../components/styles';
import { initialsOf, runnerAction } from './runner-search-model';

export function RunnerAvatar({ name, large = false }: { name: string; large?: boolean }) {
  const styles = useAppStyles();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.runnerAvatar, large && styles.runnerAvatarLarge]}
    >
      <Text
        maxFontSizeMultiplier={1.25}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.runnerAvatarText, large && styles.runnerAvatarTextLarge]}
      >
        {initialsOf(name)}
      </Text>
    </View>
  );
}

/** Only Add is a button. Keep the relationship readable as a status. */
export function RunnerRelationship({
  profile,
  busy,
  onAdd,
  full = false
}: {
  profile: PublicProfile;
  busy: boolean;
  onAdd: () => void;
  full?: boolean;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const action = runnerAction(profile);
  if (action.kind === 'add') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Add @${profile.username} as a friend`}
        disabled={busy}
        accessibilityState={{ disabled: busy }}
        onPress={onAdd}
        style={({ pressed }) => [styles.runnerAdd, pressed && styles.buttonPressed]}
      >
        <Icon name="user-plus" color={tokens.text.onAccent} size={17} />
        <Text style={styles.runnerAddText}>{full ? 'Add friend' : action.label}</Text>
      </Pressable>
    );
  }
  const confirmed = profile.relationship === 'request_sent' || profile.relationship === 'friend';
  return (
    <View
      accessible
      accessibilityLabel={`${action.label} @${profile.username}`}
      accessibilityLiveRegion="polite"
      style={styles.runnerStatus}
    >
      {confirmed && <Icon name="check" color={tokens.text.accent} size={16} />}
      <Text style={[styles.runnerStatusText, confirmed && { color: tokens.text.accent }]}>
        {action.label}
      </Text>
    </View>
  );
}
