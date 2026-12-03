import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import { RunnerSearch } from './RunnerSearch';
import { RunnerProfileSheet } from './RunnerProfileSheet';
import type { BlockedAccount, FriendRequest, Profile, ReportReason } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { BackHeader, SettingsGroup } from '../components/primitives';
import { LoopCallout } from '../components/LoopCallout';
import { useLoopGuidance } from '../components/useLoopGuidance';
import type { LoopGuidanceCue } from '../loop-guidance';
import { useAppStyles } from '../components/styles';
import {
  BLOCK_CONSEQUENCE_HINT,
  blockFailureNotice,
  blockRows,
  friendListState,
  friendRows,
  friendsErrorState,
  friendsStatusMessage,
  requestRows,
  respondFailureNotice,
  type FriendsRemoteState
} from './friends-model';
import {
  REPORT_ACKNOWLEDGED_NOTICE,
  REPORT_CONSEQUENCE_HINT,
  REPORT_REASONS_IN_ORDER,
  REPORT_REASON_LABEL,
  reportFailureNotice
} from './moderation-model';

/**
 * Friends, requests, and blocks (milestone 2.9). Every route here shipped with
 * the Foundation gate and had no surface until now, which is why Challenges
 * could show a friend board and challenges that no account could ever populate.
 *
 * Three properties this screen exists to preserve:
 *
 * - **Only the addressee answers.** The list is incoming pending requests; the
 *   API has no outgoing list, and this screen does not invent one.
 * - **A block stays reversible.** Blocking removes the friendship and hides
 *   both accounts from each other, so the blocked list is the only way back —
 *   it is always rendered when it has rows.
 */
interface FriendsData {
  readonly friends: readonly Profile[];
  readonly requests: readonly FriendRequest[];
  readonly blocks: readonly BlockedAccount[];
  readonly state: FriendsRemoteState;
  readonly reload: () => void;
  readonly answer: (requestId: string, accept: boolean) => Promise<string | undefined>;
  readonly block: (accountId: string) => Promise<string | undefined>;
  readonly unblock: (accountId: string) => Promise<string | undefined>;
}

const useFriendsData = (api: MobileApiClient, onSessionExpired: () => void): FriendsData => {
  const [friends, setFriends] = useState<readonly Profile[]>([]);
  const [requests, setRequests] = useState<readonly FriendRequest[]>([]);
  const [blocks, setBlocks] = useState<readonly BlockedAccount[]>([]);
  const [state, setState] = useState<FriendsRemoteState>('loading');
  const mounted = useRef(true);
  const generation = useRef(0);
  const sessionExpirationHandled = useRef(false);

  const expire = useCallback(
    (next: FriendsRemoteState) => {
      if (next === 'session-expired' && !sessionExpirationHandled.current) {
        sessionExpirationHandled.current = true;
        onSessionExpired();
      }
    },
    [onSessionExpired]
  );

  const load = useCallback(() => {
    const requestGeneration = ++generation.current;
    setState('loading');
    void Promise.all([api.listFriends(), api.listFriendRequests(), api.listBlocks()])
      .then(([nextFriends, nextRequests, nextBlocks]) => {
        if (!mounted.current || requestGeneration !== generation.current) return;
        setFriends(nextFriends);
        setRequests(nextRequests);
        setBlocks(nextBlocks);
        setState(friendListState(nextFriends, nextRequests));
      })
      .catch((error: unknown) => {
        if (!mounted.current || requestGeneration !== generation.current) return;
        const next = friendsErrorState(error);
        setState(next);
        expire(next);
      });
  }, [api, expire]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const answer = useCallback(
    async (requestId: string, accept: boolean) => {
      try {
        await api.respondFriendRequest(requestId, accept);
        load();
        return undefined;
      } catch (error) {
        return respondFailureNotice(error);
      }
    },
    [api, load]
  );

  const block = useCallback(
    async (accountId: string) => {
      try {
        await api.blockAccount({ accountId });
        load();
        return undefined;
      } catch (error) {
        return blockFailureNotice(error);
      }
    },
    [api, load]
  );

  const unblock = useCallback(
    async (accountId: string) => {
      try {
        await api.unblockAccount(accountId);
        load();
        return undefined;
      } catch (error) {
        return blockFailureNotice(error);
      }
    },
    [api, load]
  );

  return { friends, requests, blocks, state, reload: load, answer, block, unblock };
};

export function FriendsScreen({
  api,
  onBack,
  onSessionExpired
}: {
  api: MobileApiClient;
  onBack: () => void;
  onSessionExpired: () => void;
}) {
  const styles = useAppStyles();
  const { friends, requests, blocks, state, reload, answer, block, unblock } = useFriendsData(
    api,
    onSessionExpired
  );
  /** The runner whose profile is open, from search (SI.6). */
  const [openProfile, setOpenProfile] = useState<string>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  /** The account a reason is being chosen for, or none. */
  const [reporting, setReporting] = useState<{ accountId: string; nameLabel: string }>();

  /**
   * Filing the report. The notice never says what will happen to the other
   * account, because nothing will be reported back — saying otherwise would
   * promise an answer this app must not give.
   */
  const sendReport = async (reason: ReportReason) => {
    if (!reporting) return;
    setBusy(true);
    try {
      await api.fileReport('account', reporting.accountId, reason);
      setNotice(REPORT_ACKNOWLEDGED_NOTICE);
      setReporting(undefined);
    } catch (error) {
      setNotice(reportFailureNotice(error));
    }
    setBusy(false);
  };

  const requestList = useMemo(() => requestRows(requests), [requests]);
  const friendList = useMemo(() => friendRows(friends), [friends]);
  const blockList = useMemo(() => blockRows(blocks), [blocks]);
  const guidanceCandidates = useMemo<readonly LoopGuidanceCue[]>(
    () => (state === 'empty' ? ['friends-empty'] : []),
    [state]
  );
  const guidance = useLoopGuidance(guidanceCandidates);
  const statusMessage = friendsStatusMessage(state, notice, requestList.length);

  const act = async (action: Promise<string | undefined>) => {
    setBusy(true);
    setNotice((await action) ?? '');
    setBusy(false);
  };

  return (
    <>
      <BackHeader label="Friends" onBack={onBack} prominent />
      <Text accessibilityLiveRegion="polite" style={styles.visuallyHidden}>
        {statusMessage}
      </Text>

      {notice !== '' && (
        <View style={styles.notice}>
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeCopy}>{notice}</Text>
          </View>
        </View>
      )}

      {state === 'loading' && <Text style={styles.rowDetail}>Loading friends.</Text>}

      {requestList.length > 0 && (
        <SettingsGroup title="Requests for you">
          {requestList.map((row) => (
            <View key={row.id} style={styles.settingStack}>
              <Text accessibilityLabel={row.accessibilityLabel} style={styles.rowTitle}>
                {row.nameLabel}
              </Text>
              <View style={styles.friendRequestActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Accept the friend request from ${row.nameLabel}`}
                  disabled={busy}
                  onPress={() => void act(answer(row.id, true))}
                  style={[styles.primaryButton, styles.friendRequestAccept]}
                >
                  <Text style={styles.primaryText}>Accept</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Decline the friend request from ${row.nameLabel}`}
                  disabled={busy}
                  style={styles.friendRowAction}
                  onPress={() => void act(answer(row.id, false))}
                >
                  <Text style={styles.secondaryText}>Not now</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </SettingsGroup>
      )}

      <SettingsGroup title="Add a friend">
        {openProfile ? (
          <RunnerProfileSheet
            api={api}
            username={openProfile}
            onClose={() => setOpenProfile(undefined)}
          />
        ) : null}
        <RunnerSearch api={api} onOpenProfile={setOpenProfile} />
      </SettingsGroup>

      <SettingsGroup title="Connections">
        {friendList.map((row) => (
          <View key={row.accountId} style={styles.contactRow}>
            <View style={styles.flexCopy}>
              <Text accessibilityLabel={row.accessibilityLabel} style={styles.rowTitle}>
                {row.nameLabel}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Report ${row.nameLabel}`}
              accessibilityHint={REPORT_CONSEQUENCE_HINT}
              disabled={busy}
              style={styles.friendRowAction}
              onPress={() => setReporting({ accountId: row.accountId, nameLabel: row.nameLabel })}
            >
              <Text style={styles.settingValue}>Report</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Block ${row.nameLabel}`}
              accessibilityHint={BLOCK_CONSEQUENCE_HINT}
              disabled={busy}
              style={styles.friendRowAction}
              onPress={() => void act(block(row.accountId))}
            >
              <Text style={[styles.settingValue, styles.destructive]}>Block</Text>
            </Pressable>
          </View>
        ))}
        {!friendList.length && state !== 'loading' && (
          <Text style={styles.friendEmpty}>No friends yet.</Text>
        )}
      </SettingsGroup>

      {guidance.cue && <LoopCallout cue={guidance.cue} onDismiss={guidance.dismiss} />}

      {reporting && (
        <SettingsGroup title={`Report ${reporting.nameLabel}`}>
          <Text style={styles.settingsHint}>{REPORT_CONSEQUENCE_HINT}</Text>
          {REPORT_REASONS_IN_ORDER.map((reason) => (
            <Pressable
              key={reason}
              accessibilityRole="button"
              accessibilityLabel={`Report for ${REPORT_REASON_LABEL[reason]}`}
              disabled={busy}
              onPress={() => void sendReport(reason)}
              style={({ pressed }) => [styles.reportReason, pressed && styles.buttonPressed]}
            >
              <Text style={styles.rowTitle}>{REPORT_REASON_LABEL[reason]}</Text>
            </Pressable>
          ))}
          <View style={styles.reportCancel}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel the report"
              onPress={() => setReporting(undefined)}
              style={[styles.secondaryButton, styles.friendInviteButton]}
            >
              <Text style={styles.secondaryText}>Cancel</Text>
            </Pressable>
          </View>
        </SettingsGroup>
      )}

      {blockList.length > 0 && (
        <SettingsGroup title="Blocked accounts">
          {blockList.map((row) => (
            <View key={row.accountId} style={styles.contactRow}>
              <View style={styles.flexCopy}>
                <Text accessibilityLabel={row.accessibilityLabel} style={styles.rowTitle}>
                  {row.nameLabel}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Report ${row.nameLabel}`}
                accessibilityHint={REPORT_CONSEQUENCE_HINT}
                disabled={busy}
                onPress={() => setReporting({ accountId: row.accountId, nameLabel: row.nameLabel })}
              >
                <Text style={styles.settingValue}>Report</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Unblock ${row.nameLabel}`}
                accessibilityHint="They can send you a friend request again. It does not restore the friendship."
                disabled={busy}
                onPress={() => void act(unblock(row.accountId))}
              >
                <Text style={styles.settingValue}>Unblock</Text>
              </Pressable>
            </View>
          ))}
        </SettingsGroup>
      )}

      {(state === 'offline' || state === 'error' || state === 'configuration') && (
        <View style={styles.notice}>
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>
              {state === 'configuration' ? 'Friends need setup' : 'Friends are unavailable'}
            </Text>
            <Text style={styles.noticeCopy}>
              {state === 'configuration'
                ? 'TURFR needs an API URL before friends can load.'
                : 'Your friends, requests, and blocks could not load. Nothing was changed.'}
            </Text>
            {state !== 'configuration' && (
              <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={reload}>
                <Text style={styles.textButton}>Try again</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </>
  );
}
