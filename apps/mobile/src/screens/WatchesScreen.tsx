import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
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
  type SyncStore
} from '../health-connect-sync';
import {
  CONNECT_LABEL,
  DISCONNECT_LABEL,
  DISCONNECT_NOTE,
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
  lastCheckedLabel,
  resultLines
} from './watches-model';

/**
 * "Watches and devices" (ADR-0020 step 4c): connect Health Connect, get new
 * runs, disconnect. Android's permission sheet only ever opens from a tap
 * here (ADR-0020 decision 7).
 */
export function WatchesScreen({
  api,
  accountId,
  source,
  store,
  onBack
}: {
  api: Pick<MobileApiClient, 'createSyncedActivity' | 'uploadActivityChunk' | 'finalizeActivity'>;
  accountId: string;
  source: HealthConnectSource;
  store: SyncStore;
  onBack: () => void;
}) {
  const styles = useAppStyles();
  const [availability, setAvailability] = useState<HealthConnectAvailability>();
  const [connected, setConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>();
  const [busy, setBusy] = useState(false);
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

  const disconnect = async () => {
    setBusy(true);
    await disconnectHealthConnect({ source, store, accountId });
    setLines([DISCONNECT_NOTE]);
    await reload();
    setBusy(false);
  };

  const unavailable = availability ? availabilityNotice(availability) : undefined;
  return (
    <View>
      <BackHeader label={WATCHES_TITLE} onBack={onBack} />
      <Text style={styles.lead}>{WATCHES_INTRO}</Text>
      <Text style={styles.settingsHint}>{WATCHES_HEART_RATE}</Text>
      <Text style={styles.settingsHint}>{WATCHES_TURF}</Text>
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
            <Setting
              label={DISCONNECT_LABEL}
              destructive
              disabled={busy}
              onPress={() => void disconnect()}
            />
          </>
        ) : (
          <PrimaryButton label={CONNECT_LABEL} disabled={busy} onPress={() => void connect()} />
        )}
      </SettingsGroup>
      {lines.map((line) => (
        <Text key={line} accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {line}
        </Text>
      ))}
      <Pressable accessibilityRole="button" onPress={onBack}>
        <Text style={styles.textButton}>Done</Text>
      </Pressable>
    </View>
  );
}
