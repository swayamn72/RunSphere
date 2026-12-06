import { useEffect, useRef, useState } from 'react';
import { Pressable, Share, View } from 'react-native';
import { Text, TextInput } from '../components/Text';
import type { PublicProfile } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { useAppStyles } from '../components/styles';
import { NavigationIcon } from '../components/NavigationIcon';
import { useAppTheme } from '../theme/theme';
import { AnimatedIconSwap } from '../components/AnimatedIconSwap';
import { failureMessage } from '../failure-copy';
import {
  addFailureMessage,
  inviteShareMessage,
  markRequested,
  runnerAction,
  runnerSubtitle,
  searchEmptyMessage,
  searchQuery,
  shouldSearch
} from './runner-search-model';

/** Waits this long after the last keystroke before asking the server. */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Find runners by @username and add them, or share an invite link
 * (ADR-0014). Results already respect every runner's privacy settings.
 */
export function RunnerSearch({
  api,
  onOpenProfile
}: {
  api: Pick<MobileApiClient, 'searchRunners' | 'sendFriendRequest' | 'createFriendInvite'>;
  onOpenProfile?: (username: string) => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<readonly PublicProfile[]>([]);
  const [searched, setSearched] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    if (!shouldSearch(typed)) {
      setResults([]);
      setSearched('');
      return;
    }
    const ticket = (latest.current += 1);
    const timer = setTimeout(() => {
      void api
        .searchRunners(searchQuery(typed))
        .then((found) => {
          // Only the newest search may write, so a slow answer can't
          // overwrite the results for what was typed after it.
          if (ticket !== latest.current) return;
          setResults(found);
          setSearched(typed);
          setNotice('');
        })
        .catch((error: unknown) => {
          if (ticket === latest.current)
            setNotice(failureMessage(error, "Couldn't search right now. Try again."));
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [api, typed]);

  /** Shows Requested at once and puts Add back if the request fails (tip 10). */
  const add = async (profile: PublicProfile) => {
    setBusy(true);
    setResults((current) => markRequested(current, profile.id));
    setNotice(`Request sent to @${profile.username}.`);
    try {
      await api.sendFriendRequest({ username: profile.username });
    } catch (error) {
      setResults((current) => current.map((row) => (row.id === profile.id ? profile : row)));
      setNotice(addFailureMessage(error));
    }
    setBusy(false);
  };

  const shareInvite = async () => {
    setBusy(true);
    try {
      const invite = await api.createFriendInvite();
      await Share.share({ message: inviteShareMessage(invite.link) });
    } catch (error) {
      setNotice(failureMessage(error, "Couldn't make an invite link. Try again."));
    }
    setBusy(false);
  };

  return (
    <View style={styles.friendSearch}>
      <View style={[styles.searchField, styles.friendSearchField]}>
        <NavigationIcon name="search" color={tokens.text.secondary} size={18} />
        <TextInput
          accessibilityLabel="Search runners by username"
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setTyped}
          placeholder="Search by username"
          placeholderTextColor={tokens.text.secondary}
          style={styles.searchInput}
          value={typed}
        />
      </View>
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
          {notice}
        </Text>
      )}
      {results.map((profile) => {
        const action = runnerAction(profile);
        return (
          <View key={profile.id} style={styles.contactRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${profile.displayName}'s profile`}
              disabled={!onOpenProfile}
              onPress={() => onOpenProfile?.(profile.username)}
              style={styles.flexCopy}
            >
              <Text style={styles.rowTitle}>{profile.displayName}</Text>
              <Text style={styles.rowDetail}>{runnerSubtitle(profile)}</Text>
            </Pressable>
            {action.kind === 'add' || profile.relationship === 'request_sent' ? (
              // One element for both states, so the icon can crossfade (tip 3).
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  action.kind === 'add'
                    ? `Add @${profile.username} as a friend`
                    : `Requested @${profile.username}`
                }
                accessibilityState={{ disabled: action.kind !== 'add' || busy }}
                disabled={action.kind !== 'add' || busy}
                onPress={() => void add(profile)}
                style={styles.inlineAction}
              >
                <AnimatedIconSwap
                  name={action.kind === 'add' ? 'user-plus' : 'check'}
                  color={action.kind === 'add' ? tokens.text.accent : tokens.text.secondary}
                  size={18}
                />
                <Text style={action.kind === 'add' ? styles.link : styles.settingValue}>
                  {action.label}
                </Text>
              </Pressable>
            ) : (
              <Text style={styles.settingValue}>{action.label}</Text>
            )}
          </View>
        );
      })}
      {searched !== '' && results.length === 0 && (
        <Text style={styles.rowDetail}>{searchEmptyMessage(searched)}</Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share an invite link"
        disabled={busy}
        onPress={() => void shareInvite()}
        style={({ pressed }) => [
          styles.secondaryButton,
          styles.friendInviteButton,
          pressed && styles.buttonPressed
        ]}
      >
        <Text style={styles.secondaryText}>Invite with a link</Text>
      </Pressable>
    </View>
  );
}
