import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { radius, space } from '@runsphere/ui';
import { RunnerAvatar } from '../screens/RunnerIdentity';
import { useAppTheme } from '../theme/theme';
import { HeroFill } from './HeroFill';
import { Text } from './Text';

export interface BoardRow {
  readonly accountId: string;
  readonly rank: number;
  readonly displayName: string;
  readonly nameLabel: string;
  readonly avatarKey?: string | undefined;
  readonly minutesLabel: string;
  readonly isSelf: boolean;
  readonly accessibilityLabel: string;
}

const STEP_HEIGHT = [84, 60, 44] as const;

/** The first three stand on a podium once there are three; everyone else is a row. */
export function StandingsBoard({ rows }: { rows: readonly BoardRow[] }) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const podium = rows.length >= 3 ? rows.slice(0, 3) : [];
  const rest = rows.slice(podium.length);
  return (
    <>
      {podium.length > 0 && (
        <View style={styles.podium}>
          {[1, 0, 2].map((at) => {
            const row = podium[at]!;
            return (
              <View
                key={row.accountId}
                accessible
                accessibilityLabel={row.accessibilityLabel}
                style={styles.place}
              >
                <RunnerAvatar name={row.displayName} avatarKey={row.avatarKey} large={at === 0} />
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.4}
                  style={[styles.placeName, row.isSelf && styles.self]}
                >
                  {row.isSelf ? 'You' : row.displayName.split(' ')[0]}
                </Text>
                <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={styles.placeScore}>
                  {row.minutesLabel}
                </Text>
                <View
                  style={[styles.step, { height: STEP_HEIGHT[at] }, at === 0 && styles.stepFirst]}
                >
                  {at === 0 && <HeroFill />}
                  <Text
                    maxFontSizeMultiplier={1.2}
                    style={[styles.stepRank, at === 0 && styles.stepRankFirst]}
                  >
                    {row.rank}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}
      {rest.map((row) => (
        <View
          key={row.accountId}
          accessible
          accessibilityLabel={row.accessibilityLabel}
          style={[styles.row, row.isSelf && styles.rowSelf]}
        >
          <Text style={styles.rank}>{row.rank}</Text>
          <RunnerAvatar name={row.displayName} avatarKey={row.avatarKey} />
          <Text style={styles.name}>{row.nameLabel}</Text>
          <Text style={styles.score}>{row.minutesLabel}</Text>
        </View>
      ))}
    </>
  );
}

const createStyles = (t: ReturnType<typeof useAppTheme>['tokens']) =>
  StyleSheet.create({
    podium: {
      alignItems: 'flex-end',
      flexDirection: 'row',
      gap: space.sm,
      marginBottom: space.sm,
      marginTop: space.md
    },
    place: { alignItems: 'center', flex: 1, gap: space.xs },
    placeName: { color: t.text.primary, fontSize: 14, fontWeight: '700', maxWidth: '100%' },
    self: { color: t.text.accent },
    placeScore: { color: t.text.secondary, fontSize: 13, fontVariant: ['tabular-nums'] },
    step: {
      alignItems: 'center',
      alignSelf: 'stretch',
      backgroundColor: t.background.surfaceInset,
      borderTopLeftRadius: radius.control,
      borderTopRightRadius: radius.control,
      justifyContent: 'center',
      overflow: 'hidden'
    },
    stepFirst: { backgroundColor: t.brand.lime },
    stepRank: { color: t.text.primary, fontSize: 20, fontWeight: '700' },
    stepRankFirst: { color: t.text.onSelected },
    row: {
      alignItems: 'center',
      borderRadius: radius.control,
      flexDirection: 'row',
      gap: space.md,
      marginTop: space.xs,
      minHeight: 56,
      paddingHorizontal: space.sm,
      paddingVertical: space.sm
    },
    // Your own row is tinted with the theme colour, the same "yours" fill the map uses.
    rowSelf: { backgroundColor: t.zone.ownedFill },
    rank: {
      color: t.text.secondary,
      fontSize: 14,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      minWidth: 20,
      textAlign: 'center'
    },
    name: { color: t.text.primary, flex: 1, fontSize: 15, fontWeight: '700' },
    score: {
      color: t.text.primary,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    }
  });
