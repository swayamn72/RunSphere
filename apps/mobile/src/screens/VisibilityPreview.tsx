import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { radius, space, typeScale } from '@runsphere/ui';
import { Icon } from '../components/Icon';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { useGameWorld } from '../theme/use-game-world';
import type { Audience } from './privacy-settings-model';
import { RunnerAvatar } from './RunnerIdentity';
import { REACH_LABEL, runsReach } from './visibility-preview-model';

/** Made-up streets: nobody has a run yet, and a real place would look like theirs. */
const STREETS = [
  'M-10 44 L96 26 L214 40 L330 14',
  'M-10 104 L88 88 L196 108 L330 82',
  'M34 -10 L52 60 L40 150',
  'M112 -10 L104 64 L128 150',
  'M186 -10 L200 74 L188 150',
  'M262 -10 L252 58 L276 150'
];
// Clear of the bottom right corner, where the label sits.
const ROUTE = 'M46 92 L51 62 L48 35 L98 26 L214 40 L255 29 L252 62';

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
      <View style={[styles.map, { borderColor: tokens.border.subtle }]}>
        <Svg width="100%" height="100%" viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice">
          <Rect width={320} height={132} fill={world.map.night} />
          {STREETS.map((street) => (
            <Path key={street} d={street} stroke={world.map.road} strokeWidth={5} fill="none" />
          ))}
          {reach !== 'only_me' && (
            <>
              <Path
                d={ROUTE}
                stroke={world.route.quick}
                strokeWidth={5}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
              <Circle cx={46} cy={92} r={6} fill={world.route.quick} />
              <Circle cx={252} cy={62} r={6} fill={world.route.quick} />
            </>
          )}
        </Svg>
        <View style={styles.mapReach}>
          <Reach audience={reach} ground={world.map.night} />
        </View>
      </View>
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
  map: { borderRadius: radius.card, borderWidth: 1, height: 132, overflow: 'hidden' },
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
