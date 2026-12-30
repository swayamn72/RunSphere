import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { radius, space, typeScale } from '@runsphere/ui';
import { GlassCard } from '../components/GlassCard';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/lucide-icons';
import { PrimaryButton } from '../components/primitives';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';
import {
  CANCEL_LABEL,
  DELETE_RUNS_LABEL,
  DELETING_RUNS_LABEL,
  DISCONNECT_DELETE_HINT,
  DISCONNECT_LABEL,
  KEEP_RUNS_LABEL,
  disconnectQuestion
} from './watches-model';

export interface ConnectionAction {
  readonly label: string;
  /** Said to a screen reader when the label is short or changes while it works. */
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
}

export interface ConnectionDisconnect {
  /** The keep-or-delete choice is showing. */
  readonly choosing: boolean;
  readonly deleting: boolean;
  readonly onAsk: () => void;
  readonly onCancel: () => void;
  readonly onKeep: () => void;
  readonly onDelete: () => void;
}

/**
 * One place runs come from, on "Devices & connections": what it is, whether it
 * is connected, and its buttons. The phone's own store and every watch brand
 * share it, so they read and disconnect the same way (ADR-0020 decision 7).
 */
export function ConnectionCard({
  icon,
  name,
  detail,
  connected = false,
  busy = false,
  notes = [],
  connect,
  action,
  disconnect
}: {
  icon: IconName;
  name: string;
  detail?: string | undefined;
  connected?: boolean;
  busy?: boolean;
  /** What just happened, or what is in the way. */
  notes?: readonly string[];
  /** Beside the name, while not connected. */
  connect?: ConnectionAction | undefined;
  /** The full-width button. */
  action?: ConnectionAction | undefined;
  disconnect?: ConnectionDisconnect | undefined;
}) {
  const { tokens } = useAppTheme();
  const { card } = useGlass();
  const secondary = { color: tokens.text.secondary };
  return (
    <GlassCard style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.tile, { backgroundColor: card.selected }]}>
          <Icon name={icon} size={24} color={tokens.text.accent} />
        </View>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={[styles.name, { color: tokens.text.primary }]}>
            {name}
          </Text>
          {detail ? (
            <View style={styles.status}>
              {connected ? (
                <View style={[styles.dot, { backgroundColor: tokens.status.success }]} />
              ) : null}
              <Text style={[styles.detail, secondary]}>{detail}</Text>
            </View>
          ) : null}
        </View>
        {connect ? (
          <View style={styles.beside}>
            <PrimaryButton
              label={connect.label}
              accessibilityLabel={connect.accessibilityLabel ?? connect.label}
              compact
              disabled={busy}
              onPress={connect.onPress}
            />
          </View>
        ) : null}
      </View>
      {(disconnect?.choosing ? [] : notes).map((note) => (
        <Text key={note} accessibilityLiveRegion="polite" style={[styles.note, secondary]}>
          {note}
        </Text>
      ))}
      {disconnect?.choosing ? (
        <Choice color={tokens.text.primary} question={disconnectQuestion(name)}>
          <Text style={[styles.detail, secondary]}>{DISCONNECT_DELETE_HINT}</Text>
          <PrimaryButton
            label={KEEP_RUNS_LABEL}
            compact
            disabled={busy}
            onPress={disconnect.onKeep}
          />
          <PrimaryButton
            label={disconnect.deleting ? DELETING_RUNS_LABEL : DELETE_RUNS_LABEL}
            accessibilityLabel={DELETE_RUNS_LABEL}
            compact
            outlined
            destructive
            disabled={busy}
            onPress={disconnect.onDelete}
          />
          <PrimaryButton
            label={CANCEL_LABEL}
            compact
            outlined
            disabled={busy}
            onPress={disconnect.onCancel}
          />
        </Choice>
      ) : action || disconnect ? (
        <View style={styles.actions}>
          {action ? (
            <View style={styles.main}>
              <PrimaryButton
                label={action.label}
                accessibilityLabel={action.accessibilityLabel ?? action.label}
                compact
                disabled={busy}
                onPress={action.onPress}
              />
            </View>
          ) : null}
          {disconnect ? (
            <View style={styles.side}>
              <PrimaryButton
                label={DISCONNECT_LABEL}
                accessibilityLabel={`${DISCONNECT_LABEL} ${name}`}
                compact
                outlined
                disabled={busy}
                onPress={disconnect.onAsk}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </GlassCard>
  );
}

function Choice({
  question,
  color,
  children
}: {
  question: string;
  color: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.choice}>
      <Text accessibilityLiveRegion="polite" style={[styles.question, { color }]}>
        {question}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: space.md, padding: space.lg },
  row: { alignItems: 'center', flexDirection: 'row', gap: space.md },
  tile: {
    alignItems: 'center',
    borderRadius: radius.card,
    height: 48,
    justifyContent: 'center',
    width: 48
  },
  copy: { flex: 1, gap: space.xxs },
  name: {
    fontSize: typeScale.subheading.size,
    fontWeight: '700',
    lineHeight: typeScale.subheading.lineHeight
  },
  status: { alignItems: 'center', flexDirection: 'row', gap: space.sm },
  dot: { borderRadius: radius.pill, height: 8, width: 8 },
  detail: {
    flexShrink: 1,
    fontSize: typeScale.bodySmall.size,
    lineHeight: typeScale.bodySmall.lineHeight
  },
  note: {
    fontSize: typeScale.bodySmall.size,
    lineHeight: typeScale.bodySmall.lineHeight,
    marginTop: space.md
  },
  // `PrimaryButton` brings its own space above, for buttons stacked in a column.
  beside: { marginTop: -space.md },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  main: { flexGrow: 1, flexShrink: 1 },
  side: { flexGrow: 1 },
  choice: { marginTop: space.lg },
  question: {
    fontSize: typeScale.body.size,
    fontWeight: '700',
    lineHeight: typeScale.body.lineHeight,
    marginBottom: space.xs
  }
});
