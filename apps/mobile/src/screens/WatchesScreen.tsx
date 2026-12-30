import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { space, typeScale } from '@runsphere/ui';
import type { MobileApiClient } from '../api-client';
import { GlassCard } from '../components/GlassCard';
import { Icon } from '../components/Icon';
import { BackHeader } from '../components/primitives';
import { Text } from '../components/Text';
import { TurfrMark } from '../components/TurfrMark';
import { failureMessage } from '../failure-copy';
import type { HealthConnectAvailability, HealthConnectSource } from '../health-connect-model';
import {
  connectHealthConnect,
  disconnectHealthConnect,
  loadHealthConnectState,
  syncHealthConnect,
  type DisconnectRuns,
  type SyncStore
} from '../health-connect-sync';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';
import { ConnectionCard } from './ConnectionCard';
import {
  CONNECT_LABEL,
  DELETE_RUNS_FAILED,
  GETTING_RUNS_LABEL,
  GET_RUNS_FAILED,
  GET_RUNS_LABEL,
  HEALTH_CONNECT_PLAY_URL,
  OPEN_PLAY_STORE,
  WATCHES_HERO,
  WATCHES_INTRO,
  WATCHES_TITLE,
  WATCHES_TURF,
  availabilityNotice,
  connectHint,
  connectLabel,
  connectNotice,
  connectedDetail,
  disconnectedNote,
  resultLines,
  storeName
} from './watches-model';
import { WatchBrands, type WatchBrandsApi } from './WatchBrands';
import type { BrandReturnInbox } from '../brand-sign-in-return';

/**
 * "Watches and devices" (ADR-0020 step 4c): connect Health Connect
 * (Apple Health on iPhone), get new
 * runs, disconnect. The phone's permission sheet only ever opens from a tap
 * here, and disconnecting asks whether to keep or delete the runs already
 * added (ADR-0020 decision 7).
 */
export function WatchesScreen({
  api,
  accountId,
  source,
  store,
  onBack,
  onRunsChanged,
  brandReturns,
  openUrl
}: {
  api: Pick<
    MobileApiClient,
    'createSyncedActivity' | 'uploadActivityChunk' | 'finalizeActivity' | 'deleteRunsFromSource'
  > &
    WatchBrandsApi;
  accountId: string;
  source: HealthConnectSource;
  store: SyncStore;
  onBack: () => void;
  /** Runs were sent or deleted: lists must drop what they hold and load again. */
  onRunsChanged?: () => void;
  /** For tests: the app's own inbox and browser otherwise. */
  brandReturns?: BrandReturnInbox;
  openUrl?: (url: string) => Promise<unknown>;
}) {
  const { tokens } = useAppTheme();
  const [availability, setAvailability] = useState<HealthConnectAvailability>();
  const [connected, setConnected] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Disconnect was tapped: the keep-or-delete choice is showing. */
  const [choosing, setChoosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [lines, setLines] = useState<string[]>([]);

  const reload = useCallback(async () => {
    const [found, state] = await Promise.all([
      source.availability(),
      loadHealthConnectState(store, accountId)
    ]);
    setAvailability(found);
    setConnected(state.connected);
    setLastCheckedAt(state.lastCheckedAt);
  }, [accountId, source, store]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const getRuns = async (askForRoutes: boolean) => {
    setBusy(true);
    try {
      const summary = await syncHealthConnect({ api, source, store, accountId, askForRoutes });
      if (summary.added > 0) onRunsChanged?.();
      setLines(resultLines(summary, source.kind));
    } catch (error) {
      setLines([failureMessage(error, GET_RUNS_FAILED)]);
    } finally {
      await reload();
      setBusy(false);
    }
  };

  const connect = async () => {
    setBusy(true);
    try {
      const outcome = await connectHealthConnect({ source, store, accountId });
      const notice = connectNotice(outcome, source.kind);
      if (notice) {
        setLines([notice]);
        setBusy(false);
        return;
      }
    } catch (error) {
      setLines([failureMessage(error, GET_RUNS_FAILED)]);
      setBusy(false);
      return;
    }
    await getRuns(false);
  };

  /** Buttons for where things stand: nothing until the phone has answered. */
  const buttons = () => {
    if (availability === undefined) return {};
    if (unavailable)
      return source.kind === 'apple_health'
        ? {}
        : {
            action: {
              label: OPEN_PLAY_STORE,
              onPress: () => void Linking.openURL(HEALTH_CONNECT_PLAY_URL).catch(() => undefined)
            }
          };
    if (!connected)
      return {
        connect: {
          label: CONNECT_LABEL,
          accessibilityLabel: connectLabel(source.kind),
          onPress: () => void connect()
        }
      };
    return {
      action: {
        label: busy ? GETTING_RUNS_LABEL : GET_RUNS_LABEL,
        accessibilityLabel: GET_RUNS_LABEL,
        onPress: () => void getRuns(true)
      },
      disconnect: {
        choosing,
        deleting,
        onAsk: () => setChoosing(true),
        onCancel: () => setChoosing(false),
        onKeep: () => void disconnect('keep'),
        onDelete: () => void disconnect('delete')
      }
    };
  };

  const disconnect = async (runs: DisconnectRuns) => {
    setBusy(true);
    setDeleting(runs === 'delete');
    try {
      const deleted = await disconnectHealthConnect({
        api: {
          // Told as soon as the server has deleted them, since a later step on the phone can
          // still fail. Also for none: a retry after a lost answer finds them already gone.
          deleteRunsFromSource: async (from, account) => {
            const result = await api.deleteRunsFromSource(from, account);
            onRunsChanged?.();
            return result;
          }
        },
        source,
        store,
        accountId,
        runs
      });
      setLines([disconnectedNote(runs === 'keep' ? 'kept' : deleted)]);
    } catch (error) {
      setLines([failureMessage(error, DELETE_RUNS_FAILED)]);
    } finally {
      setChoosing(false);
      setDeleting(false);
      await reload();
      setBusy(false);
    }
  };

  const unavailable = availability ? availabilityNotice(availability, source.kind) : undefined;
  return (
    <View>
      <BackHeader label={WATCHES_TITLE} onBack={onBack} prominent />
      <Hero />
      {source.supported === false ? null : (
        <ConnectionCard
          icon="heart-pulse"
          name={storeName(source.kind)}
          detail={
            unavailable
              ? undefined
              : connected
                ? connectedDetail(lastCheckedAt)
                : connectHint(source.kind)
          }
          connected={connected && !unavailable}
          busy={busy}
          notes={unavailable ? [unavailable] : lines}
          {...buttons()}
        />
      )}
      <WatchBrands
        api={api}
        {...(brandReturns ? { brandReturns } : {})}
        {...(openUrl ? { openUrl } : {})}
        {...(onRunsChanged ? { onRunsDeleted: onRunsChanged } : {})}
      />
      <View style={styles.tip}>
        <Icon name="flag" size={20} color={tokens.text.accent} />
        <Text style={[styles.tipText, { color: tokens.text.secondary }]}>{WATCHES_TURF}</Text>
      </View>
    </View>
  );
}

/** A watch handing over to TURFR, then what comes in and who sees it. */
function Hero() {
  const { tokens } = useAppTheme();
  const { card } = useGlass();
  return (
    <GlassCard style={styles.hero}>
      <View style={styles.link}>
        <View style={[styles.watch, { backgroundColor: card.selected }]}>
          <Icon name="watch" size={28} color={tokens.text.primary} />
        </View>
        {[0, 1, 2].map((dot) => (
          <View key={dot} style={[styles.dot, { backgroundColor: tokens.text.accent }]} />
        ))}
        <TurfrMark size={HERO_TILE} />
      </View>
      <Text accessibilityRole="header" style={[styles.heroTitle, { color: tokens.text.primary }]}>
        {WATCHES_HERO}
      </Text>
      <Text style={[styles.heroText, { color: tokens.text.secondary }]}>{WATCHES_INTRO}</Text>
    </GlassCard>
  );
}

const HERO_TILE = 56;
const styles = StyleSheet.create({
  hero: { alignItems: 'center', marginBottom: space.xl, padding: space.xl },
  link: { alignItems: 'center', flexDirection: 'row', gap: space.sm, marginBottom: space.lg },
  watch: {
    alignItems: 'center',
    // The logo's own corner, so the two tiles match.
    borderRadius: HERO_TILE * 0.225,
    height: HERO_TILE,
    justifyContent: 'center',
    width: HERO_TILE
  },
  dot: { borderRadius: 3, height: 6, width: 6 },
  heroTitle: {
    fontSize: typeScale.heading.size,
    fontWeight: '700',
    lineHeight: typeScale.heading.lineHeight,
    textAlign: 'center'
  },
  heroText: {
    fontSize: typeScale.bodySmall.size,
    lineHeight: typeScale.bodySmall.lineHeight,
    marginTop: space.sm,
    textAlign: 'center'
  },
  tip: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space.md,
    marginTop: space.sm,
    paddingHorizontal: space.lg
  },
  tipText: {
    flex: 1,
    fontSize: typeScale.bodySmall.size,
    lineHeight: typeScale.bodySmall.lineHeight
  }
});
