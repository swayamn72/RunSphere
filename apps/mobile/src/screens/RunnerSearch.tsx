import { useEffect, useState } from 'react';
import { Keyboard, Share, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text, TextInput } from '../components/Text';
import type { PublicProfile } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { useAppStyles } from '../components/styles';
import { NavigationIcon } from '../components/NavigationIcon';
import { useAppTheme } from '../theme/theme';
import { Icon } from '../components/Icon';
import { RunnerAvatar, RunnerRelationship } from './RunnerIdentity';
import type { RunnerSelection } from './RunnerProfileSheet';
import { failureMessage } from '../failure-copy';
import {
  addFailureMessage,
  inviteShareMessage,
  markRequested,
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
  onSearching,
  onOpenProfile
}: {
  api: Pick<MobileApiClient, 'searchRunners' | 'sendFriendRequest' | 'createFriendInvite'>;
  onOpenProfile?: ((runner: RunnerSelection) => void) | undefined;
  onSearching?: (searching: boolean) => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<readonly PublicProfile[]>([]);
  const [searched, setSearched] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const query = shouldSearch(typed) ? searchQuery(typed) : '';
  const changeQuery = (value: string) => {
    setTyped(value);
    onSearching?.(shouldSearch(value));
  };

  useEffect(() => {
    setNotice('');
    setResults([]);
    setSearched('');
    if (!query) return;
    // Clearing the field must also invalidate a search that has already started.
    let active = true;
    const timer = setTimeout(() => {
      void api
        .searchRunners(query)
        .then((found) => {
          if (!active) return;
          setResults(found);
          setSearched(query);
        })
        .catch((error: unknown) => {
          if (active) setNotice(failureMessage(error, "Couldn't search right now. Try again."));
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, query]);

  const updateRelationship = (updated: PublicProfile) => {
    setResults((current) => current.map((row) => (row.id === updated.id ? updated : row)));
  };

  /** Shows Requested at once and puts Add back if the request fails (tip 10). */
  const add = async (profile: PublicProfile) => {
    setBusy(true);
    setResults((current) => markRequested(current, profile.id));
    setNotice('');
    try {
      await api.sendFriendRequest({ username: profile.username });
    } catch (error) {
      updateRelationship(profile);
      setNotice(addFailureMessage(error));
    }
    setBusy(false);
  };

  const shareInvite = async () => {
    Keyboard.dismiss();
    setNotice('');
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
          onChangeText={changeQuery}
          placeholder="Search runners by username"
          placeholderTextColor={tokens.text.secondary}
          style={styles.searchInput}
          value={typed}
        />
        {typed !== '' && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            style={styles.clearSearch}
            onPress={() => changeQuery('')}
          >
            <NavigationIcon name="close" size={18} color={tokens.text.secondary} />
          </Pressable>
        )}
      </View>
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.runnerFeedback}>
          {notice}
        </Text>
      )}
      {results.length > 0 && (
        <View style={styles.runnerResults}>
          {results.map((profile, index) => (
            <View key={profile.id} style={[styles.friendRow, index > 0 && styles.friendDivider]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${profile.displayName}'s profile`}
                disabled={!onOpenProfile}
                onPress={() => {
                  Keyboard.dismiss();
                  onOpenProfile?.({
                    username: profile.username,
                    onRequestChange: updateRelationship
                  });
                }}
                style={({ pressed }) => [styles.runnerResult, pressed && styles.buttonPressed]}
              >
                <RunnerAvatar name={profile.displayName} avatarKey={profile.cosmetic.avatarKey} />
                <View style={styles.flexCopy}>
                  <Text style={styles.rowTitle}>{profile.displayName}</Text>
                  <Text style={styles.rowDetail}>{runnerSubtitle(profile)}</Text>
                </View>
              </Pressable>
              <RunnerRelationship profile={profile} busy={busy} onAdd={() => void add(profile)} />
            </View>
          ))}
        </View>
      )}
      {searched !== '' && results.length === 0 && (
        <Text style={styles.rowDetail}>{searchEmptyMessage(searched)}</Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share an invite link"
        disabled={busy}
        onPress={() => void shareInvite()}
        style={({ pressed }) => [styles.friendInviteButton, pressed && styles.buttonPressed]}
      >
        <Icon name="user-plus" size={20} color={tokens.text.accent} />
        <Text style={styles.inviteLabel}>Invite with a link</Text>
      </Pressable>
    </View>
  );
}
