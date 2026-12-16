import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import type { PublicProfile } from '@runsphere/contracts';
import { ApiFailure, type MobileApiClient } from '../api-client';
import { useAppStyles } from '../components/styles';
import { AnimatedIconSwap } from '../components/AnimatedIconSwap';
import { useAppTheme } from '../theme/theme';
import { ReportPanel } from '../components/ReportPanel';
import { REPORT_CONSEQUENCE_HINT } from './moderation-model';
import { failureMessage } from '../failure-copy';
import { RunLogSection } from './RunLogSection';
import { useOpenRun } from './RunDetailHost';
import {
  addFailureMessage,
  markRequested,
  runnerAction,
  runnerSubtitle
} from './runner-search-model';
import { TEXT_TAP_SLOP } from '../components/touch';

/** Two initials from a display name, for the avatar circle. */
export const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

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
  onClose
}: {
  api: Pick<
    MobileApiClient,
    'getRunnerProfile' | 'getRunnerRuns' | 'sendFriendRequest' | 'fileReport'
  >;
  username: string;
  onClose: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [profile, setProfile] = useState<PublicProfile>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);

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
    setProfile(markRequested([profile], profile.id)[0]);
    setNotice('Request sent.');
    try {
      await api.sendFriendRequest({ username: profile.username });
    } catch (error) {
      setProfile((current) => (current?.id === before.id ? before : current));
      setNotice(addFailureMessage(error));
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
    // A flat section, not a card: both hosts (the Turf claim sheet, Friends'
    // "Add a friend" group) already draw the card around it.
    <View style={styles.runnerSheet} accessibilityViewIsModal>
      <View style={styles.runnerSheetHeader}>
        <Text style={styles.eyebrow}>RUNNER</Text>
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          accessibilityLabel="Close profile"
          onPress={onClose}
        >
          <Text style={[styles.textButton, styles.runnerSheetLink]}>Close</Text>
        </Pressable>
      </View>
      {profile ? (
        <>
          <View style={styles.runnerIdentity}>
            <View style={styles.runnerAvatar}>
              <Text style={styles.runnerAvatarText}>{initialsOf(profile.displayName)}</Text>
            </View>
            <View style={styles.runnerIdentityText}>
              <Text accessibilityRole="header" numberOfLines={2} style={styles.runnerName}>
                {profile.displayName}
              </Text>
              <Text numberOfLines={2} style={styles.profileHandle}>
                {runnerSubtitle(profile)}
              </Text>
            </View>
          </View>
          {action?.kind === 'add' || profile.relationship === 'request_sent' ? (
            // One button for Add friend and Requested, so the icon crossfades (tip 3).
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                action?.kind === 'add'
                  ? `Add @${profile.username} as a friend`
                  : `Requested @${profile.username}`
              }
              accessibilityState={{ disabled: action?.kind !== 'add' || busy }}
              disabled={action?.kind !== 'add' || busy}
              onPress={() => void add()}
              style={[styles.primaryButton, action?.kind !== 'add' && styles.requestedButton]}
            >
              <AnimatedIconSwap
                name={action?.kind === 'add' ? 'user-plus' : 'check'}
                color={action?.kind === 'add' ? tokens.text.onAccent : tokens.text.secondary}
                size={18}
              />
              <Text style={action?.kind === 'add' ? styles.primaryText : styles.secondaryText}>
                {action?.kind === 'add' ? 'Add friend' : 'Requested'}
              </Text>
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
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                accessibilityLabel={`Report @${profile.username}`}
                accessibilityHint={REPORT_CONSEQUENCE_HINT}
                onPress={() => setReporting(true)}
              >
                <Text style={[styles.textButton, styles.runnerSheetLink]}>Report</Text>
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
