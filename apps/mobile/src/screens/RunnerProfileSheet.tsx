import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import type { PublicProfile } from '@runsphere/contracts';
import { ApiFailure, type MobileApiClient } from '../api-client';
import { useAppStyles } from '../components/styles';
import { ReportPanel } from '../components/ReportPanel';
import { REPORT_CONSEQUENCE_HINT } from './moderation-model';
import { BLOCK_CONSEQUENCE_HINT, blockFailureNotice } from './friends-model';
import { failureMessage } from '../failure-copy';
import { RunLogSection } from './RunLogSection';
import { useOpenRun } from './RunDetailHost';
import {
  addFailureMessage,
  markRequested,
  runnerAction,
  runnerSubtitle
} from './runner-search-model';

/** Two initials from a display name, for the avatar circle. */
export const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

/** Title on the left, Close on the right; a list row's style misaligned them. */
const HEADER_ROW = {
  alignItems: 'center',
  flexDirection: 'row',
  justifyContent: 'space-between'
} as const;

export const BLOCKED_NOTICE = 'Blocked. You can undo this from Blocked accounts in Friends.';

/** Why a profile can't be shown: hidden and missing read the same (ADR-0014). */
export const profileUnavailableMessage = (error: unknown): string =>
  error instanceof ApiFailure && error.status === 404
    ? "This runner's profile is private."
    : failureMessage(error, "Couldn't open this profile. Try again.");

/**
 * A runner's public profile (ADR-0014, SI.6), opened from search or from a
 * name on Turf. Shows only what the server returned for this reader.
 */
export function RunnerProfileSheet({
  api,
  username,
  onClose,
  onBlocked
}: {
  api: Pick<
    MobileApiClient,
    'getRunnerProfile' | 'getRunnerRuns' | 'sendFriendRequest' | 'fileReport' | 'blockAccount'
  >;
  username: string;
  onClose: () => void;
  /** The runner was blocked: whatever is behind the sheet should reload. */
  onBlocked?: () => void;
}) {
  const styles = useAppStyles();
  const [profile, setProfile] = useState<PublicProfile>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [confirmingBlock, setConfirmingBlock] = useState(false);

  useEffect(() => {
    let active = true;
    setProfile(undefined);
    setNotice('');
    void api
      .getRunnerProfile(username)
      .then((found) => {
        if (active) setProfile(found);
      })
      .catch((error: unknown) => {
        if (active) setNotice(profileUnavailableMessage(error));
      });
    return () => {
      active = false;
    };
  }, [api, username]);

  const add = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.sendFriendRequest({ username: profile.username });
      setProfile(markRequested([profile], profile.id)[0]);
      setNotice('Request sent.');
    } catch (error) {
      setNotice(addFailureMessage(error));
    }
    setBusy(false);
  };

  /**
   * Blocking from the place a name was seen (App Review guideline 1.2), not
   * only from the friends list. What was shown of them goes at once.
   */
  const block = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.blockAccount({ accountId: profile.id });
      setProfile(undefined);
      setConfirmingBlock(false);
      setNotice(BLOCKED_NOTICE);
      onBlocked?.();
    } catch (error) {
      setNotice(blockFailureNotice(error));
    }
    setBusy(false);
  };

  const action = profile ? runnerAction(profile) : undefined;
  const openRun = useOpenRun();
  const loadRuns = useCallback(
    (cursor?: string) => api.getRunnerRuns(username, cursor),
    [api, username]
  );

  return (
    <View style={styles.recordCard} accessibilityViewIsModal>
      <View style={HEADER_ROW}>
        <Text style={styles.eyebrow}>RUNNER</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close profile" onPress={onClose}>
          <Text style={styles.textButton}>Close</Text>
        </Pressable>
      </View>
      {profile ? (
        <>
          <View style={styles.bigAvatar}>
            <Text style={styles.bigAvatarText}>{initialsOf(profile.displayName)}</Text>
          </View>
          <Text accessibilityRole="header" style={styles.profileName}>
            {profile.displayName}
          </Text>
          <Text style={styles.profileHandle}>{runnerSubtitle(profile)}</Text>
          {action?.kind === 'add' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add @${profile.username} as a friend`}
              disabled={busy}
              onPress={() => void add()}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryText}>Add friend</Text>
            </Pressable>
          ) : action ? (
            <Text style={styles.settingValue}>{action.label}</Text>
          ) : null}
          {profile.relationship !== 'self' &&
            (reporting ? (
              <ReportPanel
                api={api}
                subject={{ type: 'account', id: profile.id, nameLabel: `@${profile.username}` }}
                onFinished={(next, sent) => {
                  setNotice(next);
                  if (sent) setReporting(false);
                }}
                onCancel={() => setReporting(false)}
              />
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Report @${profile.username}`}
                accessibilityHint={REPORT_CONSEQUENCE_HINT}
                onPress={() => setReporting(true)}
              >
                <Text style={styles.textButton}>Report</Text>
              </Pressable>
            ))}
          {profile.relationship !== 'self' &&
            !reporting &&
            (confirmingBlock ? (
              <View style={styles.settingStack}>
                <Text style={styles.rowDetail}>{BLOCK_CONSEQUENCE_HINT}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Confirm blocking @${profile.username}`}
                  disabled={busy}
                  onPress={() => void block()}
                >
                  <Text style={[styles.textButton, styles.destructive]}>
                    {`Block @${profile.username}`}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel blocking"
                  onPress={() => setConfirmingBlock(false)}
                >
                  <Text style={styles.textButton}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Block @${profile.username}`}
                accessibilityHint={BLOCK_CONSEQUENCE_HINT}
                onPress={() => setConfirmingBlock(true)}
              >
                <Text style={[styles.textButton, styles.destructive]}>Block</Text>
              </Pressable>
            ))}
          <RunLogSection
            load={loadRuns}
            owner={profile.relationship === 'self'}
            {...(openRun
              ? {
                  onOpenRun: (item, origin, measureOrigin, onDeleted) =>
                    openRun({
                      item,
                      owner: profile.relationship === 'self',
                      origin,
                      measureOrigin,
                      onDeleted
                    })
                }
              : {})}
          />
        </>
      ) : notice === '' ? (
        <Text style={styles.rowDetail}>Loading…</Text>
      ) : null}
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
          {notice}
        </Text>
      )}
    </View>
  );
}
