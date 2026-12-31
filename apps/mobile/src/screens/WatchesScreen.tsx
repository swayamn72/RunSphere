import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { space, typeScale } from '@runsphere/ui';
import healthConnectLogo from '../../assets/brand/health-connect.png';
import type { MobileApiClient } from '../api-client';
import { BackHeader } from '../components/primitives';
import { Text } from '../components/Text';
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
import { DeviceSections, type Device } from './DeviceSections';
import {
  CONNECT_LABEL,
  DELETE_RUNS_FAILED,
  GETTING_RUNS_LABEL,
  GET_RUNS_FAILED,
  GET_RUNS_LABEL,
  HEALTH_CONNECT_PLAY_URL,
  OPEN_PLAY_STORE,
  WATCHES_INTRO,
  WATCHES_TITLE,
  WATCHES_TURF,
  availabilityNotice,
  connectLabel,
  connectNotice,
  disconnectedNote,
  lastCheckedLabel,
  resultLines,
  storeName
} from './watches-model';
import { useWatchBrands, type WatchBrandsApi } from './use-watch-brands';
import type { BrandReturnInbox } from '../brand-sign-in-return';

/**
 * "Devices & connections" (ADR-0020 step 4c): connect Health Connect
 * (Apple Health on iPhone) or a watch brand, get new runs, disconnect. The phone's permission sheet only ever opens from a tap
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

  const brands = useWatchBrands({ api, brandReturns, openUrl, onRunsDeleted: onRunsChanged });
  const unavailable = availability ? availabilityNotice(availability, source.kind) : undefined;
  /** Left out until the phone has answered, so it doesn't move from one list to the other. */
  const phone: Device | undefined =
    source.supported === false || availability === undefined
      ? undefined
      : {
          id: 'phone',
          name: storeName(source.kind),
          icon: 'heart-pulse',
          // Apple's icon needs its own licence, and may only be in the iPhone app.
          ...(source.kind === 'apple_health' ? {} : { logo: healthConnectLogo }),
          busy,
          ...(unavailable
            ? {
                state: 'add',
                detail: unavailable,
                add:
                  source.kind === 'apple_health'
                    ? undefined
                    : {
                        label: OPEN_PLAY_STORE,
                        accessibilityLabel: OPEN_PLAY_STORE,
                        icon: 'arrow-right',
                        onPress: () =>
                          void Linking.openURL(HEALTH_CONNECT_PLAY_URL).catch(() => undefined)
                      }
              }
            : !connected
              ? {
                  state: 'add',
                  detail: busy ? GETTING_RUNS_LABEL : undefined,
                  notes: lines,
                  add: {
                    label: CONNECT_LABEL,
                    accessibilityLabel: connectLabel(source.kind),
                    onPress: () => void connect()
                  }
                }
              : {
                  state: 'connected',
                  detail: lastCheckedLabel(lastCheckedAt),
                  notes: lines,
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
                })
        };
  const quiet = [styles.quiet, { color: tokens.text.secondary }];
  return (
    <View>
      <BackHeader label={WATCHES_TITLE} onBack={onBack} prominent compactTitle />
      <DeviceSections devices={[...(phone ? [phone] : []), ...brands.devices]} />
      {brands.orphanNote ? (
        <Text accessibilityLiveRegion="polite" style={quiet}>
          {brands.orphanNote}
        </Text>
      ) : null}
      <Text style={quiet}>{WATCHES_INTRO}</Text>
      <Text style={quiet}>{WATCHES_TURF}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  quiet: {
    fontSize: typeScale.bodySmall.size,
    lineHeight: typeScale.bodySmall.lineHeight,
    marginBottom: space.sm,
    paddingHorizontal: space.xs
  }
});
