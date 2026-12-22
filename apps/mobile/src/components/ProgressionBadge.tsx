import { Alert, StyleSheet, View } from 'react-native';
import { Pressable } from './Pressable';
import { Text } from './Text';
import type { ProgressionSummary } from '@runsphere/contracts';
import { darkTokens, space } from '@runsphere/ui';
import { progressionPresentation } from '../screens/home-progression-model';
import { XP_INFO_COPY } from '../screens/profile-overview-model';
import { gameWorld, type GameWorldPalette } from '../theme/game-world';

export function ProgressionBadge({
  summary,
  turf = false,
  hud = gameWorld.hud
}: {
  summary: ProgressionSummary | undefined;
  turf?: boolean;
  /** The map's glass for the theme showing; the badge sits on a day or night map (ADR-0017). */
  hud?: GameWorldPalette['hud'];
}) {
  if (!summary) return null;
  const { level, totalXpLabel } = progressionPresentation(summary, undefined);
  const label = level ? `${level.levelLabel} · ${totalXpLabel}` : totalXpLabel;
  const compactXp = totalXpLabel.replace(' XP', '\u00a0XP');
  const badgeLabel = summary.level ? `LVL ${summary.level.level} · ${compactXp}` : compactXp;
  const progress = level?.progress;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={progress === undefined ? label : `${label}, ${progress}% to next level`}
      accessibilityHint="Shows how XP works"
      onPress={() =>
        Alert.alert(label, level ? `${level.xpInLevelLabel}\n\n${XP_INFO_COPY}` : XP_INFO_COPY)
      }
      style={[styles.badge, turf && { backgroundColor: hud.glass, borderColor: hud.edgeSoft }]}
    >
      <Text style={[styles.label, turf && { color: hud.text }]}>{badgeLabel}</Text>
      {progress !== undefined && (
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Progress to next level"
          accessibilityValue={{ min: 0, max: 100, now: progress }}
          style={[styles.track, turf && { backgroundColor: hud.track }]}
        >
          <View style={[styles.fill, { width: `${progress}%` }]} />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-end',
    backgroundColor: darkTokens.background.surface,
    borderColor: darkTokens.border.subtle,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: space.md,
    paddingVertical: 6
  },
  label: { color: darkTokens.text.primary, fontSize: 12, fontWeight: '700' },
  track: {
    backgroundColor: darkTokens.background.surfaceRaised,
    borderRadius: 3,
    height: 3,
    marginTop: space.xs,
    overflow: 'hidden'
  },
  fill: { backgroundColor: darkTokens.action.primary, height: '100%' }
});
