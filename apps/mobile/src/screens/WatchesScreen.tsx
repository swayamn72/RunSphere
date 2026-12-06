import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import type { MobileApiClient } from '../api-client';
import { BackHeader, PrimaryButton, Setting, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { TEXT_TAP_SLOP } from '../components/touch';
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
  CONNECT_LABEL,
  DELETE_RUNS_FAILED,
  DELETE_RUNS_LABEL,
  DELETING_RUNS_LABEL,
  DISCONNECT_DELETE_HINT,
  DISCONNECT_LABEL,
  DISCONNECT_QUESTION,
  KEEP_RUNS_LABEL,
  GETTING_RUNS_LABEL,
  GET_RUNS_FAILED,
  GET_RUNS_LABEL,
  HEALTH_CONNECT_PLAY_URL,
  OPEN_PLAY_STORE,
  WATCHES_HEART_RATE,
  WATCHES_INTRO,
  WATCHES_TITLE,
  WATCHES_TURF,
  availabilityNotice,
  connectNotice,
  disconnectedNote,
  lastCheckedLabel,
  resultLines
} from './watches-model';
import { WatchBrands, type WatchBrandsApi } from './WatchBrands';
import { HeartRateStrap } from './HeartRateStrap';
import type { StrapSource, StrapStore } from '../heart-rate-strap-model';
import type { BrandReturnInbox } from '../brand-sign-in-return';

/**
 * "Watches and devices" (ADR-0020 step 4c): connect Health Connect, get new
 * runs, disconnect; add a heart rate strap for phone runs (plan 6b). Android's permission sheet only ever opens from a tap
 * here, and disconnecting asks whether to keep or delete the runs already
 * added (ADR-0020 decision 7).
 */
export function WatchesScreen({
  api,
  accountId,
  source,
  store,
  onBack,
  onRunsDeleted,
  brandReturns,
  openUrl,
  strap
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
  /** Runs went: lists that show them should load again. */
  onRunsDeleted?: () => void;
  /** For tests: the app's own inbox and browser otherwise. */
  brandReturns?: BrandReturnInbox;
  openUrl?: (url: string) => Promise<unknown>;
  /** A Bluetooth heart rate strap for phone runs (ADR-0020 plan 6b). */
  strap?: { source: StrapSource; store: StrapStore };
}) {
  const styles = useAppStyles();
  const [availability, setAvailability] = useState<HealthConnectAvailability>();
  const [connected, setConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>();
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
    setLastSyncedAt(state.lastSyncedAt);
  }, [accountId, source, store]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const getRuns = async (askForRoutes: boolean) => {
    setBusy(true);
    try {
      setLines(
        resultLines(await syncHealthConnect({ api, source, store, accountId, askForRoutes }))
      );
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
      const notice = connectNotice(outcome);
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
      const deleted = await disconnectHealthConnect({ api, source, store, accountId, runs });
      setLines([disconnectedNote(runs === 'keep' ? 'kept' : deleted)]);
      if (deleted > 0) onRunsDeleted?.();
    } catch (error) {
      setLines([failureMessage(error, DELETE_RUNS_FAILED)]);
    } finally {
      setChoosing(false);
      setDeleting(false);
      await reload();
      setBusy(false);
    }
  };

  const unavailable = availability ? availabilityNotice(availability) : undefined;
  return (
    <View>
      <BackHeader label={WATCHES_TITLE} onBack={onBack} prominent />
      <Text style={styles.settingsHint}>{WATCHES_INTRO}</Text>
      <Text style={styles.settingsHint}>{WATCHES_HEART_RATE}</Text>
      <Text style={styles.settingsHint}>{WATCHES_TURF}</Text>
      <Text accessibilityRole="header" style={styles.connectionSection}>
        Watch runs
      </Text>
      <SettingsGroup title="Health Connect">
        {availability === undefined ? null : unavailable ? (
          <>
            <Text style={styles.settingsHint}>{unavailable}</Text>
            <Setting
              label={OPEN_PLAY_STORE}
              onPress={() => void Linking.openURL(HEALTH_CONNECT_PLAY_URL).catch(() => undefined)}
            />
          </>
        ) : connected ? (
          <>
            <Setting label="Connected" value={lastCheckedLabel(lastSyncedAt)} />
            <PrimaryButton
              label={busy ? GETTING_RUNS_LABEL : GET_RUNS_LABEL}
              accessibilityLabel={GET_RUNS_LABEL}
              disabled={busy}
              onPress={() => void getRuns(true)}
            />
            {choosing ? (
              <>
                <Text style={styles.settingsHint}>{DISCONNECT_QUESTION}</Text>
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
                <Setting label={CANCEL_LABEL} disabled={busy} onPress={() => setChoosing(false)} />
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
              <Text style={styles.connectionDescription}>Imports watch runs and routes.</Text>
              <Text style={styles.connectionStatus}>Not connected</Text>
            </View>
            <PrimaryButton
              label={CONNECT_LABEL}
              displayLabel="Connect"
              compact
              outlined
              disabled={busy}
              onPress={() => void connect()}
            />
          </View>
        )}
      </SettingsGroup>
      {lines.map((line) => (
        <Text key={line} accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {line}
        </Text>
      ))}
      <WatchBrands
        api={api}
        {...(brandReturns ? { brandReturns } : {})}
        {...(openUrl ? { openUrl } : {})}
        {...(onRunsDeleted ? { onRunsDeleted } : {})}
      />
      {strap ? (
        <>
          <Text accessibilityRole="header" style={styles.connectionSection}>
            Live heart rate
          </Text>
          <HeartRateStrap accountId={accountId} source={strap.source} store={strap.store} />
        </>
      ) : null}
      <Pressable accessibilityRole="button" hitSlop={TEXT_TAP_SLOP} onPress={onBack}>
        <Text style={styles.textButton}>Done</Text>
      </Pressable>
    </View>
  );
}
