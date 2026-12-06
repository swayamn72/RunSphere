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
import { BottomSheet } from '../components/BottomSheet';
import { Icon } from '../components/Icon';
import { useAppTheme } from '../theme/theme';
import {
  BLOCK_CONSEQUENCE_HINT,
  blockFailureNotice,
  blockRows,
  friendListState,
  friendRows,
  friendsErrorState,
  friendsStatusMessage,
  answerLocally,
  requestRows,
  respondFailureNotice,
  undoAnswer,
  type FriendLists,
  type FriendsRemoteState
} from './friends-model';
import {
  REPORT_ACKNOWLEDGED_NOTICE,
  REPORT_CONSEQUENCE_HINT,
  REPORT_REASONS_IN_ORDER,
  REPORT_REASON_LABEL,
  reportFailureNotice
} from './moderation-model';
import { TEXT_TAP_SLOP } from '../components/touch';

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
  /** Resolves at once: the lists already show the answer, and a failure puts it back. */
  readonly answer: (requestId: string, accept: boolean) => Promise<string | undefined>;
  readonly block: (accountId: string) => Promise<string | undefined>;
  readonly unblock: (accountId: string) => Promise<string | undefined>;
}

const useFriendsData = (api: MobileApiClient, onSessionExpired: () => void): FriendsData => {
  const [lists, setLists] = useState<FriendLists>({ friends: [], requests: [] });
  // The lists as last rendered, so an answer can find its request without a stale closure.
  const listsRef = useRef(lists);
  listsRef.current = lists;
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

  /**
   * `quiet` refreshes after a change without blanking the screen to "Loading
   * friends.": what you just did stays on screen while the server confirms it.
   */
  const load = useCallback(
    (quiet = false) => {
      const requestGeneration = ++generation.current;
      if (!quiet) setState('loading');
      void Promise.all([api.listFriends(), api.listFriendRequests(), api.listBlocks()])
        .then(([nextFriends, nextRequests, nextBlocks]) => {
          if (!mounted.current || requestGeneration !== generation.current) return;
          setLists({ friends: nextFriends, requests: nextRequests });
          setBlocks(nextBlocks);
          setState(friendListState(nextFriends, nextRequests));
        })
        .catch((error: unknown) => {
          if (!mounted.current || requestGeneration !== generation.current) return;
          const next = friendsErrorState(error);
          // A quiet refresh that fails keeps what is shown; only a session expiry matters.
          if (quiet && next !== 'session-expired') return;
          setState(next);
          expire(next);
        });
    },
    [api, expire]
  );

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const answer = useCallback(
    async (requestId: string, accept: boolean) => {
      const request = listsRef.current.requests.find((candidate) => candidate.id === requestId);
      if (!request) return undefined;
      const addedFriend =
        accept &&
        !listsRef.current.friends.some((friend) => friend.id === request.counterpartProfile.id);
      setLists((current) => answerLocally(current, requestId, accept));
      try {
        await api.respondFriendRequest(requestId, accept);
        if (mounted.current) load(true);
        return undefined;
      } catch (error) {
        if (mounted.current) setLists((current) => undoAnswer(current, request, addedFriend));
        return respondFailureNotice(error);
      }
    },
    [api, load]
  );

  const block = useCallback(
    async (accountId: string) => {
      try {
        await api.blockAccount({ accountId });
        if (mounted.current) load(true);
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
        if (mounted.current) load(true);
        return undefined;
      } catch (error) {
        return blockFailureNotice(error);
      }
    },
    [api, load]
  );

  // Answers change the lists locally, so ready/empty follows them, not the last load.
  const shownState =
    state === 'ready' || state === 'empty' ? friendListState(lists.friends, lists.requests) : state;
  const reload = useCallback(() => load(), [load]);
  return {
    friends: lists.friends,
    requests: lists.requests,
    blocks,
    state: shownState,
    reload,
    answer,
    block,
    unblock
  };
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
  const { tokens } = useAppTheme();
  const { friends, requests, blocks, state, reload, answer, block, unblock } = useFriendsData(
    api,
    onSessionExpired
  );
  /** The runner whose profile is open, from search (SI.6). */
  const [openProfile, setOpenProfile] = useState<string>();
  const [searchReset, setSearchReset] = useState(0);
  const [notice, setNotice] = useState('');
  /**
   * The one action waiting on the server, e.g. `block:<id>`, or none. Only that
   * button waits; the rest of the screen stays usable (tip 10).
   */
  const [pending, setPending] = useState<string>();
  /** The friend whose More sheet (Report, Block) is open, or none. */
  const [actionsFor, setActionsFor] = useState<{ accountId: string; nameLabel: string }>();
  /** The account a reason is being chosen for, or none. */
  const [reporting, setReporting] = useState<{ accountId: string; nameLabel: string }>();

  /**
   * Filing the report. The notice never says what will happen to the other
   * account, because nothing will be reported back — saying otherwise would
   * promise an answer this app must not give.
   */
  const sendReport = async (reason: ReportReason) => {
    if (!reporting) return;
    setPending('report');
    try {
      await api.fileReport('account', reporting.accountId, reason);
      setNotice(REPORT_ACKNOWLEDGED_NOTICE);
      setReporting(undefined);
    } catch (error) {
      setNotice(reportFailureNotice(error));
    }
    setPending(undefined);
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

  /** Answers resolve at once (they are shown before the server replies). */
  const answerRequest = async (requestId: string, accept: boolean) => {
    setNotice('');
    setNotice((await answer(requestId, accept)) ?? '');
  };

  const act = async (key: string, run: () => Promise<string | undefined>) => {
    setPending(key);
    setNotice((await run()) ?? '');
    setPending(undefined);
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
                  onPress={() => void answerRequest(row.id, true)}
                  style={[styles.primaryButton, styles.friendRequestAccept]}
                >
                  <Text style={styles.primaryText}>Accept</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Decline the friend request from ${row.nameLabel}`}
                  style={styles.friendRowAction}
                  onPress={() => void answerRequest(row.id, false)}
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
            onBlocked={() => {
              reload();
              // Results already on screen would still offer to add them.
              setSearchReset((reset) => reset + 1);
            }}
          />
        ) : null}
        <RunnerSearch key={searchReset} api={api} onOpenProfile={setOpenProfile} />
      </SettingsGroup>

      <SettingsGroup title="Connections">
        {friendList.map((row) => (
          <View key={row.accountId} style={styles.contactRow}>
            <View style={styles.flexCopy}>
              <Text accessibilityLabel={row.accessibilityLabel} style={styles.rowTitle}>
                {row.nameLabel}
              </Text>
            </View>
            {/* Report and Block are rare and serious, so they wait behind one
                More button instead of filling every row (tip 9). */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`More for ${row.nameLabel}`}
              accessibilityState={{ busy: pending === `block:${row.accountId}` }}
              style={[styles.friendRowAction, styles.moreButton]}
              onPress={() => setActionsFor({ accountId: row.accountId, nameLabel: row.nameLabel })}
            >
              <Icon name="ellipsis" color={tokens.text.secondary} />
            </Pressable>
          </View>
        ))}
        <BottomSheet
          visible={actionsFor !== undefined}
          title={actionsFor?.nameLabel ?? ''}
          onClose={() => setActionsFor(undefined)}
        >
          {actionsFor ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Report ${actionsFor.nameLabel}`}
                accessibilityHint={REPORT_CONSEQUENCE_HINT}
                style={({ pressed }) => [styles.reportReason, pressed && styles.buttonPressed]}
                onPress={() => {
                  setReporting(actionsFor);
                  setActionsFor(undefined);
                }}
              >
                <Text style={styles.rowTitle}>Report</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Block ${actionsFor.nameLabel}`}
                accessibilityHint={BLOCK_CONSEQUENCE_HINT}
                style={({ pressed }) => [styles.reportReason, pressed && styles.buttonPressed]}
                onPress={() => {
                  const { accountId } = actionsFor;
                  setActionsFor(undefined);
                  void act(`block:${accountId}`, () => block(accountId));
                }}
              >
                <Text style={[styles.rowTitle, styles.destructive]}>Block</Text>
                <Text style={styles.settingsHint}>{BLOCK_CONSEQUENCE_HINT}</Text>
              </Pressable>
            </>
          ) : null}
        </BottomSheet>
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
              disabled={pending === 'report'}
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
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                accessibilityLabel={`Report ${row.nameLabel}`}
                accessibilityHint={REPORT_CONSEQUENCE_HINT}
                onPress={() => setReporting({ accountId: row.accountId, nameLabel: row.nameLabel })}
              >
                <Text style={styles.settingValue}>Report</Text>
              </Pressable>
              <Pressable
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                accessibilityLabel={`Unblock ${row.nameLabel}`}
                accessibilityHint="They can send you a friend request again. It does not restore the friendship."
                accessibilityState={{ busy: pending === `unblock:${row.accountId}` }}
                disabled={pending === `unblock:${row.accountId}`}
                onPress={() => void act(`unblock:${row.accountId}`, () => unblock(row.accountId))}
              >
                <Text style={styles.settingValue}>
                  {pending === `unblock:${row.accountId}` ? 'Unblocking…' : 'Unblock'}
                </Text>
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
              <Pressable
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                accessibilityLabel="Try again"
                onPress={reload}
              >
                <Text style={styles.textButton}>Try again</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </>
  );
}
