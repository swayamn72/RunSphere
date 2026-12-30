import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import type { MobileApiClient } from '../api-client';
import { BackHeader, PrimaryButton, Setting, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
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
import {
  CANCEL_LABEL,
  DELETE_RUNS_FAILED,
  DELETE_RUNS_LABEL,
  DELETING_RUNS_LABEL,
  DISCONNECT_DELETE_HINT,
  DISCONNECT_LABEL,
  KEEP_RUNS_LABEL,
  GETTING_RUNS_LABEL,
  GET_RUNS_FAILED,
  GET_RUNS_LABEL,
  HEALTH_CONNECT_PLAY_URL,
  OPEN_PLAY_STORE,
  WATCHES_INTRO,
  WATCHES_TITLE,
  WATCHES_TURF,
  availabilityNotice,
  connectHint,
  connectLabel,
  connectNotice,
  disconnectQuestion,
  disconnectedNote,
  lastCheckedLabel,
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
  const styles = useAppStyles();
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

  const unavailable = availability ? availabilityNotice(availability, source.kind) : undefined;
  return (
    <View>
      <BackHeader label={WATCHES_TITLE} onBack={onBack} prominent />
      <Text style={styles.settingsHint}>{WATCHES_INTRO}</Text>
      {source.supported === false ? null : (
        <>
          <SettingsGroup title={storeName(source.kind)}>
            {availability === undefined ? null : unavailable ? (
              <>
                <Text style={styles.settingsHint}>{unavailable}</Text>
                {source.kind === 'apple_health' ? null : (
                  <Setting
                    label={OPEN_PLAY_STORE}
                    onPress={() =>
                      void Linking.openURL(HEALTH_CONNECT_PLAY_URL).catch(() => undefined)
                    }
                  />
                )}
              </>
            ) : connected ? (
              <>
                <Setting label="Connected" value={lastCheckedLabel(lastCheckedAt)} />
                <PrimaryButton
                  label={busy ? GETTING_RUNS_LABEL : GET_RUNS_LABEL}
                  accessibilityLabel={GET_RUNS_LABEL}
                  disabled={busy}
                  onPress={() => void getRuns(true)}
                />
                {choosing ? (
                  <>
                    <Text style={styles.settingsHint}>{disconnectQuestion(source.kind)}</Text>
                    <Text style={styles.settingsHint}>{DISCONNECT_DELETE_HINT}</Text>
                    <Setting
                      label={KEEP_RUNS_LABEL}
                      disabled={busy}
                      onPress={() => void disconnect('keep')}
                    />
                    <Setting
                      label={deleting ? DELETING_RUNS_LABEL : DELETE_RUNS_LABEL}
                      destructive
                      disabled={busy}
                      onPress={() => void disconnect('delete')}
                    />
                    <Setting
                      label={CANCEL_LABEL}
                      disabled={busy}
                      onPress={() => setChoosing(false)}
                    />
                  </>
                ) : (
                  <Setting
                    label={DISCONNECT_LABEL}
                    destructive
                    disabled={busy}
                    onPress={() => setChoosing(true)}
                  />
                )}
              </>
            ) : (
              <View style={styles.connectionRow}>
                <View style={styles.connectionCopy}>
                  <Text style={styles.connectionDescription}>{connectHint(source.kind)}</Text>
                </View>
                <PrimaryButton
                  label={connectLabel(source.kind)}
                  displayLabel="Connect"
                  compact
                  outlined
                  disabled={busy}
                  onPress={() => void connect()}
                />
              </View>
            )}
          </SettingsGroup>
        </>
      )}
      {lines.map((line) => (
        <Text key={line} accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {line}
        </Text>
      ))}
      <WatchBrands
        api={api}
        {...(brandReturns ? { brandReturns } : {})}
        {...(openUrl ? { openUrl } : {})}
        {...(onRunsChanged ? { onRunsDeleted: onRunsChanged } : {})}
      />
      <Text style={styles.settingsHint}>{WATCHES_TURF}</Text>
    </View>
  );
}
