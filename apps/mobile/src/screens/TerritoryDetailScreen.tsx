import { useMemo, type ReactNode } from 'react';
import { radius, space } from '@runsphere/ui';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import type { TerritoryClaim, TerritoryClaimHistoryResponse } from '@runsphere/contracts';
import { TurfHolder, TurfStats } from './TurfSummary';
import { Chevron } from '../components/Chevron';
import { useAppTheme } from '../theme/theme';
import { formatTurfPoints, formatLoopTime, historyRow, ownerColour } from './territory-claim-model';

/** The current time to beat can differ from the all-time record. */
export interface TerritoryDetailScreenProps {
  readonly claim: TerritoryClaim;
  readonly history: TerritoryClaimHistoryResponse | null | undefined;
  readonly onRetry?: () => void;
  readonly headerAction?: ReactNode;
  readonly onBack: () => void;
  /**
   * Opens the Ghost Race confirmation (`screens.md` 1.3 and 1.4). Absent on
   * your own ground, which is also why this is optional rather than always
   * passed and disabled: there is no ghost of your own run to offer.
   */
  readonly onGhostRace?: () => void;
  /**
   * Starts a run here. Offered on any ground, including your own: keeping a
   * claim means running it again, so "run here" is the one action that is
   * always available on this page.
   */
  readonly onRunHere?: () => void;
}

export function TerritoryDetailScreen({
  claim,
  history,
  headerAction,
  onRetry,
  onBack,
  onGhostRace,
  onRunHere
}: TerritoryDetailScreenProps) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const record = history?.recordSeconds ?? claim.durationSeconds;

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to the map"
          onPress={onBack}
          style={styles.backButton}
        >
          <Chevron direction="back" color={tokens.text.primary} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>
          Turf history
        </Text>
        {headerAction}
      </View>

      <View style={styles.panel}>
        <View style={styles.holder}>
          <TurfHolder claim={claim} />
        </View>
        <View style={styles.divider}>
          <TurfStats
            items={[
              { label: 'Turf points', value: formatTurfPoints(claim.areaSqm) },
              { label: 'Record', value: formatLoopTime(record) },
              {
                label: 'Loop',
                value:
                  claim.distanceMetres && claim.distanceMetres > 0
                    ? `${(claim.distanceMetres / 1000).toFixed(1)} km`
                    : '—'
              }
            ]}
          />
        </View>
        {history && (
          <View style={styles.divider}>
            <TurfStats
              items={[
                { label: 'Challenges', value: String(history.battleCount) },
                { label: 'Defences', value: String(history.defendedCount) },
                { label: 'Captures', value: String(history.captureCount) }
              ]}
            />
          </View>
        )}
      </View>

      <Text style={styles.helper}>
        {claim.owner.isSelf
          ? `You hold this loop at ${formatLoopTime(claim.durationSeconds)}. A faster run can take it.`
          : `Beat ${formatLoopTime(claim.durationSeconds)} to challenge this loop.`}
      </Text>

      {onGhostRace && !claim.owner.isSelf ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Race ${claim.owner.displayName}'s ghost`}
          onPress={onGhostRace}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Ghost Race</Text>
        </Pressable>
      ) : null}

      {onRunHere ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Run here"
          onPress={onRunHere}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Run here</Text>
        </Pressable>
      ) : null}

      <Text accessibilityRole="header" style={styles.section}>
        Who held this turf
      </Text>
      {history === null ? (
        <Pressable
          accessibilityRole="button"
          disabled={!onRetry}
          onPress={onRetry}
          style={styles.retry}
        >
          <Text style={styles.helper}>
            {onRetry ? 'Couldn’t load history. Tap to try again.' : 'Couldn’t load history.'}
          </Text>
        </Pressable>
      ) : history === undefined ? (
        <Text style={styles.helper}>Loading history…</Text>
      ) : history.entries.length === 0 ? (
        <Text style={styles.helper}>No history yet.</Text>
      ) : (
        <View style={styles.panel}>
          {history.entries.map((entry, index) => {
            const row = historyRow(entry);
            return (
              <View
                key={entry.claimId}
                accessible
                accessibilityLabel={`${row.who}. ${row.when}. ${row.time}`}
                style={[styles.historyRow, index > 0 && styles.divider]}
              >
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor: entry.owner
                        ? entry.owner.isSelf
                          ? tokens.zone.owned
                          : ownerColour(entry.owner.id)
                        : tokens.border.strong
                    }
                  ]}
                />
                <View style={styles.identity}>
                  <Text style={styles.name}>{row.who}</Text>
                  <Text style={styles.when}>{row.when}</Text>
                </View>
                <Text style={styles.time}>{row.time}</Text>
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const createStyles = (tokens: ReturnType<typeof useAppTheme>['tokens']) =>
  StyleSheet.create({
    root: { backgroundColor: tokens.background.canvas, flex: 1 },
    content: { gap: space.md, padding: space.lg },
    header: { alignItems: 'center', flexDirection: 'row', gap: space.md, marginBottom: space.sm },
    backButton: {
      alignItems: 'center',
      backgroundColor: tokens.background.surface,
      borderColor: tokens.border.subtle,
      borderRadius: radius.pill,
      borderWidth: 1,
      height: 44,
      justifyContent: 'center',
      width: 44
    },
    title: {
      flex: 1,
      color: tokens.text.primary,
      fontSize: 20,
      fontWeight: '700',
      letterSpacing: -0.4
    },
    panel: {
      backgroundColor: tokens.background.surface,
      borderColor: tokens.border.subtle,
      borderWidth: 1,
      borderRadius: radius.sheet,
      paddingHorizontal: space.md
    },
    holder: { paddingVertical: space.lg },
    divider: { borderTopWidth: 1, borderTopColor: tokens.border.subtle },
    helper: { color: tokens.text.secondary, fontSize: 14, lineHeight: 20 },
    button: {
      alignItems: 'center',
      backgroundColor: tokens.action.primary,
      borderRadius: radius.sheet,
      justifyContent: 'center',
      minHeight: 52
    },
    buttonText: { color: tokens.text.onAccent, fontSize: 15, fontWeight: '700' },
    section: { color: tokens.text.primary, fontSize: 17, fontWeight: '700', marginTop: space.md },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.lg
    },
    identity: { flex: 1, gap: space.xs },
    dot: { borderRadius: 5, height: 10, width: 10 },
    name: { color: tokens.text.primary, fontSize: 15, fontWeight: '600' },
    when: { color: tokens.text.secondary, fontSize: 13, lineHeight: 18 },
    time: {
      color: tokens.text.primary,
      fontSize: 17,
      fontWeight: '700',
      fontVariant: ['tabular-nums']
    },
    retry: { minHeight: 48, justifyContent: 'center' }
  });
