import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import type { WearableConnection, WearableProviderId } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { brandReturns as appBrandReturns, type BrandReturnInbox } from '../brand-sign-in-return';
import { PrimaryButton, Setting, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import { failureMessage } from '../failure-copy';
import { WATCH_BRANDS } from '../launch-features';
import {
  BRAND_NAMES,
  BRANDS_TITLE,
  CONNECTING_LABEL,
  CONNECT_AGAIN_LABEL,
  DISCONNECT_FAILED,
  FINISHING_LABEL,
  accessLostNote,
  brandDisconnectQuestion,
  brandNote,
  connectFailed,
  connectLabel,
  connectedStatus,
  finishNotice,
  lastRunLabel
} from './watch-brands-model';
import {
  CANCEL_LABEL,
  DELETE_RUNS_LABEL,
  DELETING_RUNS_LABEL,
  DISCONNECT_DELETE_HINT,
  DISCONNECT_LABEL,
  KEEP_RUNS_LABEL,
  disconnectedNote
} from './watches-model';

export type WatchBrandsApi = Pick<
  MobileApiClient,
  'listWearables' | 'connectWearable' | 'finishWearable' | 'disconnectWearable'
>;

/**
 * Watch brands' own accounts in "Watches and devices" (ADR-0020 step 5c).
 * Connect opens the brand's sign-in in the phone's browser; the answer comes
 * back as a `runsphere://wearables/…` link (`brand-sign-in-return.ts`) and is
 * finished here. Disconnecting asks keep-or-delete, as Health Connect does
 * (decision 7). Shows nothing while no brand can be connected, and nothing
 * if the list can't load: Health Connect above still works.
 */
export function WatchBrands({
  api,
  brandReturns = appBrandReturns,
  openUrl = (url) => Linking.openURL(url),
  onRunsDeleted
}: {
  api: WatchBrandsApi;
  brandReturns?: BrandReturnInbox;
  openUrl?: (url: string) => Promise<unknown>;
  onRunsDeleted?: () => void;
}) {
  const styles = useAppStyles();
  const [connections, setConnections] = useState<readonly WearableConnection[]>();
  /** The brand being worked on, and how; one at a time. */
  const [busy, setBusy] = useState<{ provider: WearableProviderId; doing: string }>();
  const [choosing, setChoosing] = useState<WearableProviderId>();
  const [lines, setLines] = useState<string[]>([]);

  const reload = useCallback(async () => {
    try {
      setConnections((await api.listWearables()).connections);
    } catch {
      // Leave what was shown: the brands are an extra on this screen.
    }
  }, [api]);

  const finish = useCallback(async () => {
    const answer = brandReturns.take();
    if (!answer) return;
    setBusy({ provider: answer.provider, doing: FINISHING_LABEL });
    try {
      const { result } = await api.finishWearable(answer.provider, {
        state: answer.state,
        ...(answer.code ? { code: answer.code } : {}),
        ...(answer.error !== undefined ? { error: answer.error } : {})
      });
      // Connected needs no line of its own: the card now says so.
      setLines(result === 'connected' ? [] : [finishNotice(answer.provider, result)]);
    } catch (error) {
      setLines([failureMessage(error, finishNotice(answer.provider, 'failed'))]);
    } finally {
      await reload();
      setBusy(undefined);
    }
  }, [api, brandReturns, reload]);

  useEffect(() => {
    void reload();
    // A sign-in that came back before this screen was open finishes now.
    void finish();
    return brandReturns.subscribe(() => void finish());
  }, [brandReturns, finish, reload]);

  const connect = async (provider: WearableProviderId) => {
    setBusy({ provider, doing: CONNECTING_LABEL });
    setLines([]);
    try {
      const { authorizeUrl } = await api.connectWearable(provider);
      await openUrl(authorizeUrl);
    } catch (error) {
      setLines([failureMessage(error, connectFailed(provider))]);
    } finally {
      setBusy(undefined);
    }
  };

  const disconnect = async (provider: WearableProviderId, runs: 'keep' | 'delete') => {
    setBusy({ provider, doing: runs === 'delete' ? DELETING_RUNS_LABEL : DISCONNECT_LABEL });
    try {
      const { deleted } = await api.disconnectWearable(provider, runs);
      setLines([disconnectedNote(runs === 'keep' ? 'kept' : deleted)]);
      // Also for none: a retry after a lost answer finds them already gone.
      if (runs === 'delete') onRunsDeleted?.();
    } catch (error) {
      setLines([failureMessage(error, DISCONNECT_FAILED)]);
    } finally {
      setChoosing(undefined);
      await reload();
      setBusy(undefined);
    }
  };

  const shown =
    connections?.filter(
      (brand) => WATCH_BRANDS.includes(brand.provider) && (brand.available || brand.connected)
    ) ?? [];
  if (shown.length === 0 && lines.length === 0) return null;
  return (
    <View>
      <SettingsGroup title={BRANDS_TITLE}>
        {shown.map((brand) => {
          const { provider } = brand;
          const name = BRAND_NAMES[provider];
          const working = busy?.provider === provider ? busy.doing : undefined;
          const note = brandNote(provider);
          if (!brand.connected)
            return (
              <View key={provider}>
                <View style={styles.connectionRow}>
                  <View style={styles.connectionCopy}>
                    <Text style={styles.rowTitle}>{name}</Text>
                    {note ? <Text style={styles.connectionDescription}>{note}</Text> : null}
                  </View>
                  <PrimaryButton
                    label={working ?? connectLabel(provider)}
                    displayLabel={working ?? 'Connect'}
                    outlined
                    compact
                    accessibilityLabel={connectLabel(provider)}
                    disabled={busy !== undefined}
                    onPress={() => void connect(provider)}
                  />
                </View>
              </View>
            );
          return (
            <View key={provider}>
              <View
                accessible
                accessibilityLabel={`${name}, ${working ?? connectedStatus(lastRunLabel(brand.lastSyncedAt))}`}
                style={styles.connectionRow}
              >
                <View style={styles.connectionCopy}>
                  <Text style={styles.rowTitle}>{name}</Text>
                  <Text style={styles.connectionDescription}>
                    {working ?? connectedStatus(lastRunLabel(brand.lastSyncedAt))}
                  </Text>
                </View>
              </View>
              {brand.needsReconnect ? (
                <>
                  <Text style={styles.settingsHint}>{accessLostNote(provider)}</Text>
                  {brand.available ? (
                    <PrimaryButton
                      label={CONNECT_AGAIN_LABEL}
                      disabled={busy !== undefined}
                      onPress={() => void connect(provider)}
                    />
                  ) : null}
                </>
              ) : null}
              {choosing === provider ? (
                <>
                  <Text style={styles.settingsHint}>{brandDisconnectQuestion(provider)}</Text>
                  <Text style={styles.settingsHint}>{DISCONNECT_DELETE_HINT}</Text>
                  <Setting
                    label={KEEP_RUNS_LABEL}
                    disabled={busy !== undefined}
                    onPress={() => void disconnect(provider, 'keep')}
                  />
                  <Setting
                    label={
                      working === DELETING_RUNS_LABEL ? DELETING_RUNS_LABEL : DELETE_RUNS_LABEL
                    }
                    destructive
                    disabled={busy !== undefined}
                    onPress={() => void disconnect(provider, 'delete')}
                  />
                  <Setting
                    label={CANCEL_LABEL}
                    disabled={busy !== undefined}
                    onPress={() => setChoosing(undefined)}
                  />
                </>
              ) : (
                <Setting
                  label={`${DISCONNECT_LABEL} ${name}`}
                  destructive
                  disabled={busy !== undefined}
                  onPress={() => setChoosing(provider)}
                />
              )}
            </View>
          );
        })}
      </SettingsGroup>
      {lines.map((line) => (
        <Text key={line} accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {line}
        </Text>
      ))}
    </View>
  );
}
