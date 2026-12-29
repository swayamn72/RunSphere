import type { ProgressionSummary } from '@runsphere/contracts';
import { View } from 'react-native';
import { Chevron } from '../components/Chevron';
import { NavigationIcon } from '../components/NavigationIcon';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { SettingsButton } from '../components/SettingsButton';
import { Skeleton } from '../components/Skeleton';
import { space } from '@runsphere/ui';
import { useAppStyles } from '../components/styles';
import { progressionPresentation } from './home-progression-model';
import { CrewAvatar } from '../components/CrewMascot';
import { pickedCrew } from '../crew';
import { achievementCount } from './profile-overview-model';
import { useAppTheme } from '../theme/theme';

/** Compact runner identity shared with the Turf map. */
export function ProfileIdentityHead({
  name,
  initials,
  avatarKey,
  progression,
  handle,
  tier,
  flush = false,
  onPickAvatar,
  onEditName,
  onOpenSettings
}: {
  name: string;
  initials: string;
  avatarKey: string | undefined;
  progression: ProgressionSummary | undefined;
  /** The @username, once loaded (ADR-0014). */
  handle?: string;
  tier?: string;
  /** Inside the Profile stack, which spaces sections itself. */
  flush?: boolean;
  onPickAvatar: () => void;
  onEditName: () => void;
  onOpenSettings: () => void;
}) {
  const styles = useAppStyles();
  const character = pickedCrew(avatarKey);
  const level = progression && progressionPresentation(progression, undefined).level?.levelLabel;
  const subtitle = [handle && `@${handle}`, level, tier].filter(Boolean).join(' · ');
  return (
    <View style={[styles.profileHeader, flush && styles.profileHeaderFlush]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change your picture"
        onPress={onPickAvatar}
        style={({ pressed }) => [
          styles.bigAvatar,
          styles.profileIdentityAvatar,
          pressed && styles.buttonPressed
        ]}
      >
        {character ? (
          <CrewAvatar character={character} size={64} />
        ) : (
          <Text style={styles.bigAvatarText}>{initials}</Text>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}. Edit your display name`}
        onPress={onEditName}
        style={styles.profileIdentityCopy}
      >
        <Text accessibilityRole="header" style={[styles.profileName, styles.profileIdentityName]}>
          {name}
        </Text>
        {subtitle ? <Text style={styles.profileHandle}>{subtitle}</Text> : null}
      </Pressable>
      <SettingsButton onPress={onOpenSettings} />
    </View>
  );
}

export function ProfileLevel({ summary }: { summary: ProgressionSummary }) {
  const styles = useAppStyles();
  const { level, totalXpLabel } = progressionPresentation(summary, undefined);
  const progress = level?.progress;
  return (
    <View style={styles.profileLevelCard}>
      <View style={styles.profileLevelHeader}>
        <Text accessibilityRole="header" style={styles.profileStatValue}>
          {level?.levelLabel ?? 'Runner XP'}
        </Text>
        <Text style={styles.statTileSuffix}>{totalXpLabel} total</Text>
      </View>
      {progress !== undefined && (
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Progress to next level"
          accessibilityValue={{ min: 0, max: 100, now: progress }}
          style={styles.progressTrack}
        >
          <View style={[styles.progressFill, { width: `${progress}%` }]} />
        </View>
      )}
      {level && (
        <Text style={styles.statTileSuffix}>
          {level.terminal ? 'Top level reached' : level.xpInLevelLabel}
        </Text>
      )}
    </View>
  );
}

export function ProfileOverviewSkeleton({ section }: { section: 'identity' | 'card' }) {
  const styles = useAppStyles();
  return section === 'identity' ? (
    <View
      accessibilityLabel="Loading profile"
      accessibilityState={{ busy: true }}
      accessible
      style={[styles.profileHeader, styles.profileHeaderFlush]}
    >
      <Skeleton width={64} height={64} round />
      <View style={[styles.profileIdentityCopy, { gap: space.sm }]}>
        <Skeleton width="75%" height={24} />
        <Skeleton width="55%" height={14} />
      </View>
    </View>
  ) : (
    <View style={[styles.profileLevelCard, { gap: space.sm }]}>
      <Skeleton width="45%" height={18} />
      <Skeleton width="75%" height={10} />
    </View>
  );
}

/** One row: how many are earned, and the way in to the list. */
export function AchievementRow({
  earned,
  total,
  onOpen
}: {
  /** Missing when it couldn't load. */
  earned: number | undefined;
  /** Missing until the list loads; the row then leaves out the bar. */
  total?: number | undefined;
  onOpen: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const count = achievementCount(earned, total);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Achievements. ${count}`}
      android_ripple={{ color: tokens.scrim.subtle }}
      onPress={onOpen}
      style={({ pressed }) => [styles.achievementRow, pressed && styles.buttonPressed]}
    >
      <NavigationIcon name="medal" color={tokens.text.accent} size={32} />
      <View style={styles.achievementCopy}>
        <Text style={styles.achievementTitle}>Achievements</Text>
        <Text style={styles.achievementCount}>{count}</Text>
        {total && earned !== undefined ? (
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: tokens.text.accent,
                  width: `${Math.min(100, (earned / total) * 100)}%`
                }
              ]}
            />
          </View>
        ) : null}
      </View>
      <Chevron direction="forward" size={20} color={tokens.text.secondary} />
    </Pressable>
  );
}
