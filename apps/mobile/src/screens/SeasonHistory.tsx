import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { darkTokens as night, radius, space, type SemanticTokens } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import type {
  TerritoryClaimSeasonListResponse,
  TerritoryClaimSeasonRecapResponse,
  TerritoryHallOfFameResponse
} from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import {
  SEASONS_EMPTY,
  hallEmptyMessage,
  recapView,
  recordRows,
  seasonRows
} from './season-history-model';

type Api = Pick<
  MobileApiClient,
  'getTerritorySeasonRecap' | 'getTerritoryHallOfFame' | 'getTerritorySeasons'
>;

/**
 * The reader's last-season recap, the all-time records near them and the
 * seasons there have been (M2.5, M2.6). Each part loads on its own, so one
 * failing leaves the others; a part that fails simply isn't shown.
 */
export function SeasonHistory({ api }: { api: Api }) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => historyStyles(tokens), [tokens]);
  const [recap, setRecap] = useState<TerritoryClaimSeasonRecapResponse>();
  const [hall, setHall] = useState<TerritoryHallOfFameResponse | null>();
  const [seasons, setSeasons] = useState<TerritoryClaimSeasonListResponse>();

  useEffect(() => {
    let active = true;
    const keep =
      <T,>(set: (value: T) => void) =>
      (value: T) => {
        if (active) set(value);
      };
    void api
      .getTerritorySeasonRecap()
      .then(keep(setRecap))
      .catch(() => undefined);
    void api
      .getTerritoryHallOfFame()
      .then(keep(setHall))
      .catch(() => {
        if (active) setHall(null);
      });
    void api
      .getTerritorySeasons()
      .then(keep(setSeasons))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  const recapCard = recap ? recapView(recap) : undefined;
  const hallEmpty = hall ? hallEmptyMessage(hall) : undefined;
  const seasonList = seasons ? seasonRows(seasons) : [];
  // When nobody held a claim, the season row already says it.
  const emptySeason =
    recap?.unavailableReason === 'held_nothing' &&
    seasonList.find((season) => !season.current)?.claims === 0;

  return (
    <>
      {hall !== null && (
        <View style={styles.hall}>
          <View style={styles.heading}>
            <NavigationIcon name="trophy" size={24} color={night.text.accent} />
            <Text accessibilityRole="header" style={styles.hallTitle}>
              Hall of Fame
            </Text>
            {hall?.scopeKey && <Text style={styles.place}>{hall.scopeKey}</Text>}
          </View>
          {!hall ? (
            <View
              accessible
              accessibilityLabel="Loading records"
              accessibilityState={{ busy: true }}
            >
              {[0, 1].map((index) => (
                <View key={index} style={styles.record}>
                  <View style={styles.recordCopy}>
                    <View style={[styles.placeholder, { width: '70%' }]} />
                    <View style={[styles.placeholder, { width: '50%' }]} />
                    <View style={[styles.placeholder, { width: '38%' }]} />
                  </View>
                  <View style={[styles.placeholder, { width: 68, height: 24 }]} />
                </View>
              ))}
            </View>
          ) : hallEmpty ? (
            <Text style={styles.emptyHall}>{hallEmpty}</Text>
          ) : (
            recordRows(hall).map((row) => (
              <View
                key={row.key}
                accessible
                accessibilityLabel={row.accessibilityLabel}
                style={styles.record}
              >
                <View style={styles.recordCopy}>
                  <Text style={styles.category}>{row.title}</Text>
                  <Text style={styles.holder}>{row.holder}</Text>
                  <Text style={styles.date}>{row.month}</Text>
                </View>
                <View style={styles.score}>
                  <Text style={styles.points}>{row.points}</Text>
                  <Text style={styles.date}>{row.unit}</Text>
                </View>
              </View>
            ))
          )}
        </View>
      )}

      {recapCard && !('empty' in recapCard) && (
        <>
          <Text accessibilityRole="header" style={styles.title}>
            {recapCard.title}
          </Text>
          <View style={[styles.list, styles.recap]}>
            <Text style={styles.month}>{recapCard.headline}</Text>
            {recapCard.lines.map((line) => (
              <Text key={line} style={styles.detail}>
                {line}
              </Text>
            ))}
          </View>
        </>
      )}

      {seasons && (
        <>
          <Text accessibilityRole="header" style={styles.title}>
            Turf seasons
          </Text>
          {seasonList.length === 0 ? (
            <Text style={styles.detail}>{SEASONS_EMPTY}</Text>
          ) : (
            <View style={styles.list}>
              {seasonList.map((row, index) => (
                <View
                  key={row.key}
                  accessible
                  accessibilityLabel={`${row.title}. ${row.detail}`}
                  style={[styles.season, index > 0 && styles.divider]}
                >
                  <Text style={styles.month}>{row.title}</Text>
                  <Text style={[styles.detail, row.current && styles.current]}>{row.detail}</Text>
                </View>
              ))}
            </View>
          )}
        </>
      )}
      {recapCard && 'empty' in recapCard && !emptySeason && (
        <Text style={styles.footnote}>{recapCard.empty}</Text>
      )}
    </>
  );
}

const historyStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    // The same night surface as the Turf score on Home.
    hall: {
      backgroundColor: night.background.surface,
      borderRadius: radius.card,
      paddingHorizontal: space.lg,
      marginTop: space.xs
    },
    heading: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: space.sm,
      rowGap: space.xs,
      paddingVertical: space.lg
    },
    hallTitle: { color: night.text.primary, fontSize: 20, fontWeight: '700', letterSpacing: -0.4 },
    placeholder: {
      backgroundColor: night.border.subtle,
      height: 14,
      borderRadius: radius.chip,
      marginVertical: 3
    },
    place: { color: night.text.secondary, marginLeft: 'auto', fontSize: 13, fontWeight: '500' },
    emptyHall: {
      color: night.text.secondary,
      fontSize: 14,
      lineHeight: 20,
      paddingBottom: space.lg
    },
    record: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: space.md,
      rowGap: space.sm,
      borderTopColor: night.border.subtle,
      borderTopWidth: 1,
      paddingVertical: space.lg
    },
    recordCopy: { flexGrow: 1, flexBasis: 160, gap: space.xxs },
    category: { color: night.text.primary, fontSize: 15, fontWeight: '700', lineHeight: 21 },
    holder: { color: night.text.primary, fontSize: 14, lineHeight: 20 },
    date: { color: night.text.secondary, fontSize: 12, lineHeight: 17 },
    score: { alignItems: 'flex-end', marginLeft: 'auto', maxWidth: '100%' },
    points: {
      color: night.text.accent,
      fontSize: 24,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      letterSpacing: -0.5
    },
    title: {
      color: t.text.primary,
      fontSize: 20,
      fontWeight: '700',
      letterSpacing: -0.4,
      marginTop: space.xl,
      marginBottom: space.sm
    },
    list: {
      backgroundColor: t.background.surface,
      borderRadius: radius.card,
      borderWidth: 1,
      borderColor: t.border.subtle,
      paddingHorizontal: space.lg
    },
    recap: { paddingVertical: space.lg, gap: space.xs },
    season: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: space.sm,
      alignItems: 'center',
      paddingVertical: space.lg
    },
    divider: { borderTopWidth: 1, borderTopColor: t.border.subtle },
    month: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    detail: { color: t.text.secondary, fontSize: 13, lineHeight: 19 },
    current: { color: t.text.accent, fontWeight: '600' },
    footnote: { color: t.text.secondary, fontSize: 13, lineHeight: 19, marginTop: space.sm }
  });
