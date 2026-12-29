import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { RunnerSearch } from './RunnerSearch';
import type { RunnerSelection } from './RunnerProfileSheet';
import { RunnerAvatar } from './RunnerIdentity';
import { ReportPanel } from '../components/ReportPanel';
import type { BlockedAccount, FriendRequest, Profile } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { BackHeader, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { SceneCard } from '../components/SceneCard';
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
import { REPORT_CONSEQUENCE_HINT } from './moderation-model';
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
  onOpenRunner,
  onSessionExpired
}: {
  api: MobileApiClient;
  onBack: () => void;
  onOpenRunner?: ((runner: RunnerSelection) => void) | undefined;
  onSessionExpired: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const { friends, requests, blocks, state, reload, answer, block, unblock } = useFriendsData(
    api,
    onSessionExpired
  );
  const [searchReset, setSearchReset] = useState(0);
  const [notice, setNotice] = useState('');
  const [searching, setSearching] = useState(false);
  /**
   * The one action waiting on the server, e.g. `block:<id>`, or none. Only that
   * button waits; the rest of the screen stays usable (tip 10).
   */
  const [pending, setPending] = useState<string>();
  /** The friend whose More sheet (Report, Block) is open, or none. */
  const [actionsFor, setActionsFor] = useState<{ accountId: string; nameLabel: string }>();
  /** The account a reason is being chosen for, or none. */
  const [reporting, setReporting] = useState<{ accountId: string; nameLabel: string }>();

  const [reportError, setReportError] = useState('');
  const closeActions = () => {
    setActionsFor(undefined);
    setReporting(undefined);
    setReportError('');
  };

  const requestList = useMemo(() => requestRows(requests), [requests]);
  const friendList = useMemo(() => friendRows(friends), [friends]);
  const blockList = useMemo(() => blockRows(blocks), [blocks]);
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

      <RunnerSearch
        key={searchReset}
        api={api}
        onOpenProfile={
          onOpenRunner &&
          ((runner) =>
            onOpenRunner({
              ...runner,
              onBlocked: () => {
                reload();
                // Results already on screen would still offer to add them.
                setSearchReset((reset) => reset + 1);
              }
            }))
        }
        onSearching={setSearching}
      />

      {!searching && !friendList.length && (state === 'ready' || state === 'empty') && (
        <SceneCard
          scene="friends"
          title="No friends yet."
          body="Search for a runner above, or share your invite link."
        />
      )}

      {!searching && friendList.length > 0 && (
        <SettingsGroup title="Connections">
          {friendList.map((row, index) => (
            <View key={row.accountId} style={[styles.friendRow, index > 0 && styles.friendDivider]}>
              <RunnerAvatar name={row.nameLabel} avatarKey={row.avatarKey} />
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
                onPress={() =>
                  setActionsFor({ accountId: row.accountId, nameLabel: row.nameLabel })
                }
              >
                <Icon name="ellipsis" color={tokens.text.secondary} />
              </Pressable>
            </View>
          ))}
        </SettingsGroup>
      )}

      <BottomSheet
        visible={Boolean(actionsFor || reporting)}
        title={reporting ? `Report ${reporting.nameLabel}` : (actionsFor?.nameLabel ?? '')}
        onClose={closeActions}
      >
        {reporting ? (
          <>
            {reportError !== '' && (
              <Text accessibilityLiveRegion="polite" style={styles.runnerFeedback}>
                {reportError}
              </Text>
            )}
            <ReportPanel
              inSheet
              api={api}
              subject={{ type: 'account', id: reporting.accountId, nameLabel: reporting.nameLabel }}
              onCancel={closeActions}
              onFinished={(next, sent) => {
                if (sent) {
                  closeActions();
                  setNotice(next);
                } else setReportError(next);
              }}
            />
          </>
        ) : actionsFor ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Report ${actionsFor.nameLabel}`}
              accessibilityHint={REPORT_CONSEQUENCE_HINT}
              style={({ pressed }) => [
                styles.reportReason,
                styles.reportInSheet,
                pressed && styles.buttonPressed
              ]}
              onPress={() => setReporting(actionsFor)}
            >
              <Text style={styles.rowTitle}>Report</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Block ${actionsFor.nameLabel}`}
              accessibilityHint={BLOCK_CONSEQUENCE_HINT}
              style={({ pressed }) => [
                styles.reportReason,
                styles.reportInSheet,
                pressed && styles.buttonPressed
              ]}
              onPress={() => {
                const { accountId } = actionsFor;
                closeActions();
                void act(`block:${accountId}`, () => block(accountId));
              }}
            >
              <Text style={[styles.rowTitle, styles.destructive]}>Block</Text>
              <Text style={styles.rowDetail}>{BLOCK_CONSEQUENCE_HINT}</Text>
            </Pressable>
          </>
        ) : null}
      </BottomSheet>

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
              {state === 'configuration'
                ? 'Friends unavailable. Try again later.'
                : state === 'offline'
                  ? 'Offline. Check your connection.'
                  : 'Couldn’t load friends.'}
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
