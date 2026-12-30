import { StyleSheet, View } from 'react-native';
import { radius, space, typeScale } from '@runsphere/ui';
import { Icon } from '../components/Icon';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { useGameWorld } from '../theme/use-game-world';
import { PreviewMap } from './PreviewMap';
import type { Audience } from './privacy-settings-model';
import { RunnerAvatar } from './RunnerIdentity';
import { REACH_LABEL, runsReach } from './visibility-preview-model';

/** Step 2's "What others see": it changes as the runner picks. */
export function VisibilityPreview({
  name,
  username,
  avatarKey,
  profile,
  runs
}: {
  name: string;
  username: string;
  avatarKey: string | undefined;
  profile: Audience;
  runs: Audience;
}) {
  const { tokens } = useAppTheme();
  const world = useGameWorld();
  const reach = runsReach(profile, runs);
  return (
    <View
      accessible
      accessibilityLabel={`What others see. Your profile: ${REACH_LABEL[profile]}. Your runs: ${REACH_LABEL[reach]}.`}
      style={[
        styles.card,
        { backgroundColor: tokens.background.surfaceRaised, borderColor: tokens.border.subtle }
      ]}
    >
      <Text style={[styles.label, { color: tokens.text.secondary }]}>What others see</Text>
      <View style={styles.person}>
        <RunnerAvatar name={name} avatarKey={avatarKey} large />
        <View style={styles.names}>
          <Text numberOfLines={1} style={[styles.name, { color: tokens.text.primary }]}>
            {name}
          </Text>
          <Text numberOfLines={1} style={[styles.username, { color: tokens.text.secondary }]}>
            {`@${username}`}
          </Text>
        </View>
        {profile !== 'everyone' && <Reach audience={profile} />}
      </View>
      <PreviewMap route={reach === 'only_me' ? 'none' : 'whole'}>
        <View style={styles.mapReach}>
          <Reach audience={reach} ground={world.map.night} />
        </View>
      </PreviewMap>
    </View>
  );
}

function Reach({ audience, ground }: { audience: Audience; ground?: string }) {
  const { tokens } = useAppTheme();
  return (
    <View
      style={[
        styles.reach,
        { backgroundColor: ground ?? tokens.background.canvas, borderColor: tokens.border.subtle }
      ]}
    >
      <Icon
        name={audience === 'everyone' ? 'eye' : audience === 'friends' ? 'users' : 'lock'}
        size={16}
        color={tokens.text.primary}
      />
      <Text style={[styles.reachText, { color: tokens.text.primary }]}>
        {REACH_LABEL[audience]}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.sheet, borderWidth: 1, gap: space.md, padding: space.lg },
  label: { fontSize: typeScale.caption.size, fontWeight: '600' },
  person: { alignItems: 'center', flexDirection: 'row', gap: space.md },
  names: { flex: 1 },
  name: { fontSize: typeScale.heading.size, fontWeight: '700' },
  username: { fontSize: typeScale.body.size },
  mapReach: { bottom: space.sm, position: 'absolute', right: space.sm },
  reach: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs
  },
  reachText: { fontSize: typeScale.caption.size, fontWeight: '600' }
});
