import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { HeroFill } from '../components/HeroFill';
import { NavigationIcon } from '../components/NavigationIcon';
import { Skeleton } from '../components/Skeleton';
import { Text } from '../components/Text';
import { openNativeChoices } from '../components/native-choices';
import { slopFor } from '../components/touch';
import { haptic } from '../haptics';
import { useAppTheme } from '../theme/theme';
import type { ProfileTrainingView, TrainingWindow } from './profile-training-model';

const WINDOWS: readonly TrainingWindow[] = [4, 8, 12];
const NO_VALUE = '—';
/** Height of the tallest bar; the rest of the plot is room for the value above it. */
const BAR_HEIGHT = 108;
const PLOT_HEIGHT = 132;
const GRID_LINES = [0, 1, 2, 3, 4, 5] as const;
const PICKER_HEIGHT = 40;

const windowLabel = (weeks: TrainingWindow) => `Last ${weeks} weeks`;
export const TRAINING_EMPTY = 'Your weekly distance shows up here after a run.';
export const NO_5K_YET = 'No 5K yet';
const barKm = (km: number) => (Number.isFinite(km) && km > 0 ? km : 0);

/**
 * The runner's training on their profile: distance by week, runs, average pace,
 * best 5K and Turf points. Every figure arrives formatted; only bar heights are
 * worked out here.
 */
export function ProfileTraining({
  view,
  windowWeeks,
  onWindowChange,
  turfPoints,
  loading,
  onRetry
}: {
  view: ProfileTrainingView | undefined;
  windowWeeks: TrainingWindow;
  onWindowChange: (weeks: TrainingWindow) => void;
  turfPoints: string | undefined;
  loading: boolean;
  onRetry: () => void;
}) {
  const { tokens, colorScheme } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const [choosing, setChoosing] = useState(false);
  const best5k = view?.best5k ?? NO_VALUE;
  const choose = (weeks: TrainingWindow) => {
    setChoosing(false);
    if (weeks === windowWeeks) return;
    haptic('select');
    onWindowChange(weeks);
  };
  const openPicker = () => {
    const opened = openNativeChoices({
      title: 'Training period',
      labels: WINDOWS.map(windowLabel),
      selected: WINDOWS.indexOf(windowWeeks),
      scheme: colorScheme,
      onChoose: (index) => choose(WINDOWS[index]!)
    });
    if (!opened) setChoosing((open) => !open);
  };
  const picker = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Training period, ${windowLabel(windowWeeks)}`}
      accessibilityState={{ expanded: choosing }}
      hitSlop={slopFor(PICKER_HEIGHT)}
      onPress={openPicker}
      style={({ pressed }) => [styles.picker, pressed && styles.pressed]}
    >
      <Text style={styles.pickerText}>{windowLabel(windowWeeks)}</Text>
      <View style={{ transform: [{ rotate: choosing ? '-90deg' : '90deg' }] }}>
        <NavigationIcon name="chevron" color={tokens.text.primary} size={16} />
      </View>
    </Pressable>
  );

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        Training
      </Text>

      {choosing ? (
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Training period"
          style={styles.choices}
        >
          {WINDOWS.map((weeks) => {
            const checked = weeks === windowWeeks;
            return (
              <Pressable
                key={weeks}
                accessibilityRole="radio"
                accessibilityLabel={windowLabel(weeks)}
                accessibilityState={{ checked }}
                onPress={() => choose(weeks)}
                style={({ pressed }) => [
                  styles.choice,
                  checked && styles.choiceChecked,
                  pressed && styles.pressed
                ]}
              >
                <Text style={[styles.choiceText, checked && styles.choiceTextChecked]}>
                  {windowLabel(weeks)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {view ? (
        <View
          accessibilityState={{ busy: loading }}
          style={[styles.card, loading && styles.updating]}
        >
          <View style={styles.header}>
            <View
              accessible
              accessibilityLabel={`Total distance, ${view.distance}`}
              style={styles.total}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit style={styles.distance}>
                {view.distance}
              </Text>
            </View>
            {picker}
          </View>
          {/* An empty window says so in one line: no empty chart, no row of
              zeros and dashes underneath it. */}
          {view.empty ? (
            <Text style={styles.message}>{TRAINING_EMPTY}</Text>
          ) : (
            <WeeklyBars weeks={view.weeks} styles={styles} />
          )}
          {view.empty ? null : (
            <View style={styles.footer}>
              <View
                accessible
                accessibilityLabel={view.runs === NO_VALUE ? 'No runs to show yet' : view.runs}
                style={styles.footerItem}
              >
                <NavigationIcon name="runner" color={tokens.text.accent} size={20} />
                <Text style={styles.footerText}>{view.runs}</Text>
              </View>
              <View style={styles.footerDivider} />
              <View
                accessible
                accessibilityLabel={
                  view.pace === NO_VALUE
                    ? 'No average pace yet'
                    : `Pace, ${view.pace.replace('/km', 'per km')}`
                }
                style={styles.footerItem}
              >
                <NavigationIcon name="timer" color={tokens.text.accent} size={20} />
                <Text style={styles.footerText}>{view.pace}</Text>
              </View>
            </View>
          )}
        </View>
      ) : loading ? (
        <View
          accessible
          accessibilityLabel="Loading training"
          accessibilityState={{ busy: true }}
          style={styles.card}
        >
          <Skeleton width="45%" height={40} />
          <Skeleton height={PLOT_HEIGHT} />
          <Skeleton width="75%" height={20} />
        </View>
      ) : (
        <View style={styles.card}>
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            Training isn’t available right now. Your runs are safe.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            onPress={onRetry}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.tiles}>
        <View
          accessible
          accessibilityLabel={
            best5k !== NO_VALUE
              ? `Best 5K, ${best5k}`
              : view
                ? 'Best 5K, no time yet'
                : loading
                  ? 'Best 5K, loading'
                  : 'Best 5K, not available right now'
          }
          style={styles.tile}
        >
          <NavigationIcon name="trophy" color={tokens.text.accent} size={24} />
          <Text style={styles.caption}>Best 5K</Text>
          {best5k === NO_VALUE && view ? (
            // A lone dash read as something that failed to load.
            <Text style={styles.tileEmpty}>{NO_5K_YET}</Text>
          ) : (
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.tileValue}>
              {best5k}
            </Text>
          )}
        </View>
        <View
          accessible
          accessibilityLabel={
            turfPoints === undefined
              ? 'Turf points, not available right now'
              : `Turf points, ${turfPoints}`
          }
          style={[styles.tile, styles.turfTile]}
        >
          <HeroFill />
          <NavigationIcon name="flag" color={tokens.text.onSelected} size={24} />
          <Text style={[styles.caption, styles.onLime]}>Turf points</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tileValue, styles.onLime]}>
            {turfPoints ?? NO_VALUE}
          </Text>
        </View>
      </View>
    </View>
  );
}

function WeeklyBars({
  weeks,
  styles
}: {
  weeks: ProfileTrainingView['weeks'];
  styles: ReturnType<typeof createStyles>;
}) {
  const longest = Math.max(0, ...weeks.map((week) => barKm(week.km)));
  if (longest === 0)
    return (
      <View style={styles.empty}>
        <Text style={styles.message}>No distance recorded for these weeks.</Text>
      </View>
    );

  // The four-week layout has room for a labelled scale. Round the step
  // up to a whole leading digit (16 km gives marks at 0, 4, 8, 12, 16, 20).
  const showScale = weeks.length === 4;
  const rawStep = longest / (GRID_LINES.length - 1);
  const unit = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const step = Math.ceil(rawStep / unit) * unit;
  const topKm = showScale ? step * (GRID_LINES.length - 1) : longest;
  const last = weeks.length - 1;
  // Twelve columns are about 20 dp each on a small phone. Text is thinned
  // counting back from the latest week, which always keeps its own; the spoken
  // summary still has every week.
  const valueEvery = weeks.length > 8 ? 2 : 1;
  const labelEvery = Math.ceil(weeks.length / 4);
  const summary = weeks
    .map(({ label, value }) => `${label}, ${/km$/.test(value) ? value : `${value} km`}`)
    .join('. ');

  return (
    <View
      accessible
      accessibilityRole="image"
      style={showScale && styles.scaleInset}
      accessibilityLabel={`Distance by week, oldest first. ${summary}.`}
    >
      <View style={styles.plot}>
        {GRID_LINES.map((line) => (
          <View
            key={line}
            testID="training-grid-line"
            style={[
              styles.gridLine,
              { bottom: (BAR_HEIGHT / (GRID_LINES.length - 1)) * line },
              line === 0 && styles.baseline
            ]}
          >
            {showScale && (
              <Text
                style={styles.tick}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.1}
              >
                {String(Number((step * line).toPrecision(3)))}
              </Text>
            )}
          </View>
        ))}
        {weeks.map((week, index) => {
          const km = barKm(week.km);
          return (
            <View key={`${week.label}-${index}`} style={styles.column}>
              {(last - index) % valueEvery === 0 ? (
                <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={styles.barValue}>
                  {week.value}
                </Text>
              ) : null}
              {km > 0 ? (
                <View
                  testID="training-bar"
                  style={[
                    styles.bar,
                    index === last && styles.latestBar,
                    { height: Math.max(2, (km / topKm) * BAR_HEIGHT) }
                  ]}
                >
                  {index === last ? null : <View style={styles.priorFill} />}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
      <View style={styles.weekLabels}>
        {weeks.map((week, index) => (
          <View key={`${week.label}-${index}`} style={styles.labelColumn}>
            {(last - index) % labelEvery === 0 ? (
              <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={styles.weekLabel}>
                {week.label}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const createStyles = (t: SemanticTokens) => {
  // Lime is faint on a white card, so there the latest bar gets an olive edge
  // and earlier bars are tinted from olive instead of lime.
  const limeNeedsEdge = t.text.accent !== t.brand.lime;
  return StyleSheet.create({
    section: { gap: space.md },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.sm,
      justifyContent: 'space-between'
    },
    heading: { color: t.text.primary, fontSize: 20, fontWeight: '700', letterSpacing: -0.2 },
    total: { flexShrink: 1 },
    picker: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderRadius: radius.pill,
      flexDirection: 'row',
      gap: space.sm,
      minHeight: PICKER_HEIGHT,
      paddingHorizontal: space.md
    },
    pickerText: { color: t.text.primary, fontSize: 13, fontWeight: '600' },
    pressed: { opacity: 0.8 },
    choices: { flexDirection: 'row', gap: space.sm },
    choice: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.control,
      borderWidth: 1,
      flex: 1,
      justifyContent: 'center',
      minHeight: 48,
      paddingHorizontal: space.xs
    },
    choiceChecked: { backgroundColor: t.action.selected, borderColor: t.action.selected },
    choiceText: {
      color: t.text.primary,
      fontSize: 13,
      fontWeight: '600',
      textAlign: 'center'
    },
    choiceTextChecked: { color: t.text.onSelected },
    card: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 1,
      gap: space.md,
      padding: space.lg
    },
    updating: { opacity: 0.6 },
    distance: {
      color: t.text.primary,
      fontSize: 40,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      letterSpacing: -0.8
    },
    caption: { color: t.text.secondary, fontSize: 14 },
    message: { color: t.text.secondary, fontSize: 15, lineHeight: 22 },
    empty: { justifyContent: 'center', minHeight: 72 },
    plot: {
      alignItems: 'flex-end',
      flexDirection: 'row',
      height: PLOT_HEIGHT
    },
    scaleInset: { marginLeft: 30 },
    tick: {
      color: t.text.secondary,
      fontSize: 11,
      lineHeight: 14,
      position: 'absolute',
      right: '100%',
      top: -7,
      width: 28,
      textAlign: 'left'
    },
    gridLine: {
      backgroundColor: t.border.subtle,
      height: 1,
      left: 0,
      position: 'absolute',
      right: 0
    },
    baseline: { backgroundColor: t.border.strong },
    column: { alignItems: 'center', flex: 1, height: '100%', justifyContent: 'flex-end' },
    // Wider than a narrow column on purpose: it stays centred over its bar
    // instead of being cut off.
    barValue: {
      color: t.text.primary,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      marginBottom: space.xxs,
      textAlign: 'center',
      width: 44
    },
    bar: {
      // Opaque, so grid lines don't show through the tinted fill.
      backgroundColor: t.background.surface,
      borderTopLeftRadius: radius.sm,
      borderTopRightRadius: radius.sm,
      overflow: 'hidden',
      width: '74%'
    },
    latestBar: {
      backgroundColor: t.brand.lime,
      ...(limeNeedsEdge && {
        borderBottomWidth: 0,
        borderColor: t.text.accent,
        borderWidth: 1
      })
    },
    priorFill: { backgroundColor: t.text.accent, flex: 1, opacity: limeNeedsEdge ? 0.65 : 0.45 },
    weekLabels: { flexDirection: 'row', marginTop: space.sm },
    labelColumn: { alignItems: 'center', flex: 1 },
    weekLabel: { color: t.text.secondary, fontSize: 11, textAlign: 'center', width: 56 },
    footer: {
      borderTopColor: t.border.subtle,
      borderTopWidth: 1,
      columnGap: space.md,
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      paddingTop: space.md,
      rowGap: space.sm
    },
    footerDivider: { alignSelf: 'stretch', backgroundColor: t.border.subtle, width: 1 },
    footerItem: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: space.sm },
    footerText: {
      color: t.text.primary,
      flexShrink: 1,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '600'
    },
    retry: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      borderColor: t.border.strong,
      borderRadius: radius.control,
      borderWidth: 1,
      justifyContent: 'center',
      minHeight: 48,
      paddingHorizontal: space.lg
    },
    retryText: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    tiles: { flexDirection: 'row', gap: space.md },
    tile: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 1,
      flex: 1,
      gap: space.xs,
      minWidth: 0,
      padding: space.lg
    },
    turfTile: { backgroundColor: t.brand.lime, borderWidth: 0, overflow: 'hidden', padding: 17 },
    onLime: { color: t.text.onSelected },
    tileEmpty: { color: t.text.secondary, fontSize: 15, fontWeight: '600', marginTop: space.xs },
    tileValue: {
      color: t.text.primary,
      fontSize: 28,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      letterSpacing: -0.4
    }
  });
};
