import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import type { WearableConnection, WearableProviderId } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { brandReturns as appBrandReturns, type BrandReturnInbox } from '../brand-sign-in-return';
import { Text } from '../components/Text';
import { failureMessage } from '../failure-copy';
import { WATCH_BRANDS } from '../launch-features';
import { useAppTheme } from '../theme/theme';
import { ConnectionCard } from './ConnectionCard';
import {
  BRAND_NAMES,
  CONNECTING_LABEL,
  CONNECT_AGAIN_LABEL,
  DISCONNECT_FAILED,
  FINISHING_LABEL,
  accessLostNote,
  brandNote,
  connectFailed,
  connectLabel,
  connectedStatus,
  finishNotice,
  lastRunLabel
} from './watch-brands-model';
import { CONNECT_LABEL, disconnectedNote } from './watches-model';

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
  const { tokens } = useAppTheme();
  const [connections, setConnections] = useState<readonly WearableConnection[]>();
  /** The brand being worked on, and how; one at a time. */
  const [busy, setBusy] = useState<{
    provider: WearableProviderId;
    doing: 'connecting' | 'finishing' | 'keeping' | 'deleting';
  }>();
  const [choosing, setChoosing] = useState<WearableProviderId>();
  /** What came of the last thing done, shown on that brand's card. */
  const [note, setNote] = useState<{ provider: WearableProviderId; text: string }>();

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
    setBusy({ provider: answer.provider, doing: 'finishing' });
    try {
      const { result } = await api.finishWearable(answer.provider, {
        state: answer.state,
        ...(answer.code ? { code: answer.code } : {}),
        ...(answer.error !== undefined ? { error: answer.error } : {})
      });
      // Connected needs no line of its own: the card now says so.
      setNote(
        result === 'connected'
          ? undefined
          : { provider: answer.provider, text: finishNotice(answer.provider, result) }
      );
    } catch (error) {
      setNote({
        provider: answer.provider,
        text: failureMessage(error, finishNotice(answer.provider, 'failed'))
      });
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
    setBusy({ provider, doing: 'connecting' });
    setNote(undefined);
    try {
      const { authorizeUrl } = await api.connectWearable(provider);
      await openUrl(authorizeUrl);
    } catch (error) {
      setNote({ provider, text: failureMessage(error, connectFailed(provider)) });
    } finally {
      setBusy(undefined);
    }
  };

  const disconnect = async (provider: WearableProviderId, runs: 'keep' | 'delete') => {
    setBusy({ provider, doing: runs === 'delete' ? 'deleting' : 'keeping' });
    try {
      const { deleted } = await api.disconnectWearable(provider, runs);
      setNote({ provider, text: disconnectedNote(runs === 'keep' ? 'kept' : deleted) });
      // Also for none: a retry after a lost answer finds them already gone.
      if (runs === 'delete') onRunsDeleted?.();
    } catch (error) {
      setNote({ provider, text: failureMessage(error, DISCONNECT_FAILED) });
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
  // A brand that can't be connected any more has no card left to speak from.
  const orphan = note && !shown.some((brand) => brand.provider === note.provider);
  if (shown.length === 0 && !orphan) return null;
  return (
    <View>
      {shown.map((brand) => {
        const { provider } = brand;
        const doing = busy?.provider === provider ? busy.doing : undefined;
        const signingIn =
          doing === 'connecting'
            ? CONNECTING_LABEL
            : doing === 'finishing'
              ? FINISHING_LABEL
              : undefined;
        const lost = brand.connected && brand.needsReconnect;
        const notes = [
          ...(lost ? [accessLostNote(provider)] : []),
          ...(note?.provider === provider ? [note.text] : [])
        ];
        return (
          <ConnectionCard
            key={provider}
            icon="watch"
            name={BRAND_NAMES[provider]}
            detail={
              signingIn ??
              (lost
                ? lastRunLabel(brand.lastSyncedAt)
                : brand.connected
                  ? connectedStatus(lastRunLabel(brand.lastSyncedAt))
                  : brandNote(provider))
            }
            connected={brand.connected && !lost && !signingIn}
            busy={busy !== undefined}
            notes={notes}
            connect={
              brand.connected
                ? undefined
                : {
                    label: CONNECT_LABEL,
                    accessibilityLabel: connectLabel(provider),
                    onPress: () => void connect(provider)
                  }
            }
            action={
              lost && brand.available
                ? { label: CONNECT_AGAIN_LABEL, onPress: () => void connect(provider) }
                : undefined
            }
            disconnect={
              brand.connected
                ? {
                    choosing: choosing === provider,
                    deleting: doing === 'deleting',
                    onAsk: () => setChoosing(provider),
                    onCancel: () => setChoosing(undefined),
                    onKeep: () => void disconnect(provider, 'keep'),
                    onDelete: () => void disconnect(provider, 'delete')
                  }
                : undefined
            }
          />
        );
      })}
      {orphan ? (
        <Text accessibilityLiveRegion="polite" style={{ color: tokens.text.secondary }}>
          {note.text}
        </Text>
      ) : null}
    </View>
  );
}
