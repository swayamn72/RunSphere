import { useCallback, useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import type { PublicProfile } from '@runsphere/contracts';
import { ApiFailure, type MobileApiClient } from '../api-client';
import { useAppStyles } from '../components/styles';
import { BottomSheet } from '../components/BottomSheet';
import { NavigationIcon } from '../components/NavigationIcon';
import { Skeleton } from '../components/Skeleton';
import { RunnerAvatar, RunnerRelationship } from './RunnerIdentity';
import { useAppTheme } from '../theme/theme';
import { ReportPanel } from '../components/ReportPanel';
import { REPORT_CONSEQUENCE_HINT } from './moderation-model';
import { BLOCK_CONSEQUENCE_HINT, blockFailureNotice } from './friends-model';
import { TEXT_TAP_SLOP } from '../components/touch';
import { failureMessage } from '../failure-copy';
import { RunLogSection } from './RunLogSection';
import { useOpenRun } from './RunDetailHost';
import { addFailureMessage, markRequested, runnerSubtitle } from './runner-search-model';

export interface RunnerSelection {
  username: string;
  /** The search list stays mounted. Reflect changes even if the sheet closes mid-request. */
  onRequestChange?: (profile: PublicProfile) => void;
  /** After a block, so the screen that opened the sheet stops showing them. */
  onBlocked?: () => void;
}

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
  onRequestChange,
  onBlocked,
  onClose
}: RunnerSelection & {
  api: Pick<
    MobileApiClient,
    'getRunnerProfile' | 'getRunnerRuns' | 'sendFriendRequest' | 'fileReport' | 'blockAccount'
  >;
  onClose: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [profile, setProfile] = useState<PublicProfile>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [visible, setVisible] = useState(true);
  const close = useCallback(() => setVisible(false), []);
  useEffect(() => {
    // Inline so a run can expand above us and shrink back to the same card.
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (reporting) {
        setReporting(false);
        setNotice('');
      } else close();
      return true;
    });
    return () => listener.remove();
  }, [close, reporting]);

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

  /**
   * Shows "Requested" at once and lets the server catch up (tip 10 in
   * docs/plans/motion-and-feel.md). A failure puts the Add button back.
   */
  const add = async () => {
    if (!profile) return;
    const before = profile;
    setBusy(true);
    const requested = markRequested([profile], profile.id)[0]!;
    setProfile(requested);
    onRequestChange?.(requested);
    setNotice('');
    try {
      await api.sendFriendRequest({ username: profile.username });
    } catch (error) {
      setProfile((current) => (current?.id === before.id ? before : current));
      onRequestChange?.(before);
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

  const openRun = useOpenRun();
  const loadRuns = useCallback(
    (cursor?: string) => api.getRunnerRuns(username, cursor),
    [api, username]
  );

  const header = (
    <View style={styles.runnerIdentity}>
      {profile && !reporting ? (
        <>
          <RunnerAvatar name={profile.displayName} avatarKey={profile.cosmetic.avatarKey} large />
          <View style={styles.runnerIdentityText}>
            <Text numberOfLines={2} accessibilityRole="header" style={styles.runnerName}>
              {profile.displayName}
            </Text>
            <Text numberOfLines={2} style={styles.runnerSubtitle}>
              {runnerSubtitle(profile)}
            </Text>
          </View>
        </>
      ) : (
        <Text accessibilityRole="header" style={[styles.runnerName, styles.flexCopy]}>
          {reporting ? `Report @${username}` : 'Runner profile'}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close profile"
        onPress={close}
        style={({ pressed }) => [styles.runnerClose, pressed && styles.buttonPressed]}
      >
        <NavigationIcon name="close" size={20} color={tokens.text.primary} />
      </Pressable>
    </View>
  );

  return (
    <BottomSheet inline visible={visible} title={header} onClose={close} onDismiss={onClose}>
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.runnerFeedback}>
          {notice}
        </Text>
      )}
      {profile && reporting ? (
        <ReportPanel
          inSheet
          api={api}
          subject={{ type: 'account', id: profile.id, nameLabel: `@${profile.username}` }}
          onFinished={(next, sent) => {
            setNotice(next);
            if (sent) setReporting(false);
          }}
          onCancel={() => {
            setReporting(false);
            setNotice('');
          }}
        />
      ) : profile ? (
        <>
          <View style={styles.runnerActions}>
            <RunnerRelationship profile={profile} busy={busy} full onAdd={() => void add()} />
            {profile.relationship !== 'self' && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Report @${profile.username}`}
                accessibilityHint={REPORT_CONSEQUENCE_HINT}
                onPress={() => {
                  setNotice('');
                  setReporting(true);
                }}
                style={({ pressed }) => [styles.runnerReport, pressed && styles.buttonPressed]}
              >
                <NavigationIcon name="flag" size={16} color={tokens.text.secondary} />
                <Text style={styles.runnerStatusText}>Report</Text>
              </Pressable>
            )}
          </View>
          {profile.relationship !== 'self' &&
            (confirmingBlock ? (
              <View style={styles.settingStack}>
                <Text style={styles.rowDetail}>{BLOCK_CONSEQUENCE_HINT}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Confirm blocking @${profile.username}`}
                  disabled={busy}
                  hitSlop={TEXT_TAP_SLOP}
                  onPress={() => void block()}
                >
                  <Text style={[styles.textButton, styles.destructive]}>
                    {`Block @${profile.username}`}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel blocking"
                  hitSlop={TEXT_TAP_SLOP}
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
                hitSlop={TEXT_TAP_SLOP}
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
        <View
          accessible
          accessibilityLabel="Loading profile"
          accessibilityState={{ busy: true }}
          style={styles.runnerLoading}
        >
          <Skeleton width="48%" height={16} />
          <Skeleton width="75%" height={12} />
        </View>
      ) : null}
    </BottomSheet>
  );
}
