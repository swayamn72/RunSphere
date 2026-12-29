import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { space } from '@runsphere/ui';
import { useAppStyles } from '../components/styles';
import { CountUp } from '../components/CountUp';
import { Text } from '../components/Text';
import { DELETE_CONFIRM, type StatCell, type SplitRow } from './run-detail-layout-model';

/** Keep a time or pace on one line. Let the grid lose columns as the text grows. */
export function RunStatGrid({ cells, note }: { cells: readonly StatCell[]; note?: string | null }) {
  const styles = useAppStyles();
  const { width, fontScale } = useWindowDimensions();
  const available = (width - 2 * space.xl - 2) / (fontScale || 1);
  const columns = available < 230 ? 1 : available < 345 || cells.length === 4 ? 2 : 3;
  return (
    <View style={styles.runStatGrid}>
      {cells.map((cell, index) => (
        <View
          key={cell.label}
          style={[
            styles.runStatCell,
            index % columns > 0 && styles.runStatDivider,
            { width: columns === 3 ? '33.33%' : columns === 2 ? '50%' : '100%' }
          ]}
          accessible
          accessibilityLabel={`${cell.label}, ${cell.value}`}
        >
          {cell.count ? (
            <CountUp
              value={cell.count.to}
              format={cell.count.format}
              delayMs={cell.count.delayMs}
              durationMs={cell.count.durationMs}
              render={(shown) => <StatValue value={shown} />}
            />
          ) : (
            <StatValue value={cell.value} />
          )}
          <Text style={[styles.metricCellLabel, styles.runStatLabel]}>{cell.label}</Text>
        </View>
      ))}
      {note ? (
        <Text accessibilityLiveRegion="polite" style={styles.runStatNote}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/** "3.2 km" with the unit smaller, so the number is what you read. */
function StatValue({ value }: { value: string }) {
  const styles = useAppStyles();
  const [, number, unit] = /^([\d.:,]+)( \D+)$/.exec(value) ?? [];
  return (
    <Text style={[styles.metricCellValue, styles.runStatValue]}>
      {number ?? value}
      {unit ? <Text style={styles.runStatUnit}>{unit}</Text> : null}
    </Text>
  );
}

export function RunSplits({ rows }: { rows: readonly SplitRow[] }) {
  const styles = useAppStyles();
  // A short run with no measured split pace has only its total distance and climb.
  if (
    !rows.length ||
    (rows.length === 1 && !rows[0]!.bar && (!rows[0]!.climb || rows[0]!.climb === '0 m'))
  )
    return null;
  return (
    <View style={styles.runAnalysisCard}>
      <Text accessibilityRole="header" style={styles.runSectionTitle}>
        Splits
      </Text>
      {rows.map((split, index) => (
        <View
          key={split.label}
          style={[styles.splitRow, index > 0 && styles.runAnalysisDivider]}
          accessible
          accessibilityLabel={[
            split.label,
            split.pace,
            split.climb,
            split.fastest ? 'best km' : null
          ]
            .filter(Boolean)
            .join(', ')}
        >
          <Text style={styles.splitLabel}>
            {split.fastest ? `${split.label} · Best` : split.label}
          </Text>
          {split.bar > 0 && (
            <View style={styles.splitBarTrack}>
              <View style={[styles.splitBar, { width: `${Math.round(split.bar * 100)}%` }]} />
            </View>
          )}
          <Text style={styles.splitValue}>
            {split.climb ? `${split.pace} · ${split.climb}` : split.pace}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function BestEfforts({ rows }: { rows: readonly StatCell[] }) {
  const styles = useAppStyles();
  if (!rows.length) return null;
  return (
    <View style={styles.runAnalysisCard}>
      <Text accessibilityRole="header" style={styles.runSectionTitle}>
        Best efforts
      </Text>
      {rows.map((effort, index) => (
        <View key={effort.label} style={[styles.splitRow, index > 0 && styles.runAnalysisDivider]}>
          <Text style={styles.splitLabel}>{effort.label}</Text>
          <Text style={styles.splitValue}>{effort.value}</Text>
        </View>
      ))}
    </View>
  );
}

/** Both ways of opening a run must ask before deleting it. */
export function DeleteRunAction({
  busy,
  error,
  onDelete
}: {
  busy: boolean;
  error: string;
  onDelete: () => void;
}) {
  const styles = useAppStyles();
  const [confirming, setConfirming] = useState(false);
  return (
    <View style={styles.runDeleteArea}>
      {confirming && <Text style={styles.rowDetail}>{DELETE_CONFIRM}</Text>}
      {error && confirming ? (
        <Text style={styles.runDeleteText} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        accessibilityState={{ disabled: busy, busy }}
        style={styles.runDeleteAction}
        onPress={confirming ? onDelete : () => setConfirming(true)}
      >
        <Text style={styles.runDeleteText}>
          {busy
            ? 'Deleting…'
            : !confirming
              ? 'Delete run'
              : error
                ? 'Retry delete'
                : 'Yes, delete it'}
        </Text>
      </Pressable>
      {confirming && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={styles.runDeleteAction}
          onPress={() => setConfirming(false)}
        >
          <Text style={styles.secondaryText}>Keep it</Text>
        </Pressable>
      )}
    </View>
  );
}
