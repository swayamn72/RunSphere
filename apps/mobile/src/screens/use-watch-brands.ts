import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import type { WearableConnection, WearableProviderId } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { brandReturns as appBrandReturns, type BrandReturnInbox } from '../brand-sign-in-return';
import { failureMessage } from '../failure-copy';
import { WATCH_BRANDS } from '../launch-features';
import type { Device } from './DeviceSections';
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
 * (decision 7). No devices while no brand can be connected, and none if the
 * list can't load: the phone's own store still works.
 */
export const useWatchBrands = ({
  api,
  brandReturns = appBrandReturns,
  openUrl = (url) => Linking.openURL(url),
  onRunsDeleted
}: {
  api: WatchBrandsApi;
  brandReturns?: BrandReturnInbox | undefined;
  openUrl?: ((url: string) => Promise<unknown>) | undefined;
  onRunsDeleted?: (() => void) | undefined;
}): {
  devices: Device[];
  /** News about a brand that can't be connected any more, so has no row to say it on. */
  orphanNote: string | undefined;
} => {
  const [connections, setConnections] = useState<readonly WearableConnection[]>();
  /** The brand being worked on, and how; one at a time. */
  const [busy, setBusy] = useState<{
    provider: WearableProviderId;
    doing: 'connecting' | 'finishing' | 'keeping' | 'deleting';
  }>();
  const [choosing, setChoosing] = useState<WearableProviderId>();
  /** What came of the last thing done, shown with that brand. */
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
      // Connected needs no line of its own: its place on the screen says so.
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
  const orphan = note && !shown.some((brand) => brand.provider === note.provider);
  return {
    orphanNote: orphan ? note.text : undefined,
    devices: shown.map((brand): Device => {
      const { provider } = brand;
      const doing = busy?.provider === provider ? busy.doing : undefined;
      const signingIn =
        doing === 'connecting'
          ? CONNECTING_LABEL
          : doing === 'finishing'
            ? FINISHING_LABEL
            : undefined;
      const lost = brand.connected && brand.needsReconnect;
      return {
        id: provider,
        name: BRAND_NAMES[provider],
        icon: 'watch',
        state: lost ? 'lost' : brand.connected ? 'connected' : 'add',
        detail:
          signingIn ??
          (lost
            ? accessLostNote(provider)
            : brand.connected
              ? lastRunLabel(brand.lastSyncedAt)
              : undefined),
        busy: busy !== undefined,
        notes: note?.provider === provider ? [note.text] : [],
        ...(brand.connected
          ? {
              about: lost ? undefined : brandNote(provider),
              action:
                lost && brand.available
                  ? { label: CONNECT_AGAIN_LABEL, onPress: () => void connect(provider) }
                  : undefined,
              disconnect: {
                choosing: choosing === provider,
                deleting: doing === 'deleting',
                onAsk: () => setChoosing(provider),
                onCancel: () => setChoosing(undefined),
                onKeep: () => void disconnect(provider, 'keep'),
                onDelete: () => void disconnect(provider, 'delete')
              }
            }
          : {
              add: {
                label: CONNECT_LABEL,
                accessibilityLabel: connectLabel(provider),
                onPress: () => void connect(provider)
              }
            })
      };
    })
  };
};
