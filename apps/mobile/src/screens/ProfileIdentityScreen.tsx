import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text, TextInput } from '../components/Text';
import type { IdentityResponse, Profile } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { AuthFailure } from '../auth-failure';
import { BackHeader, PrimaryButton, Setting, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { useConfirm } from '../components/useConfirm';
import { useAppTheme } from '../theme/theme';
import {
  DISPLAY_NAME_MAX,
  identityErrorState,
  validateDisplayName,
  type IdentityState
} from './profile-model';
import { TEXT_TAP_SLOP } from '../components/touch';
import { UsernameAndArea } from './UsernameAndArea';

/**
 * The display name (milestone 2.9).
 *
 * This is the one identity a social surface may reveal about an account, and
 * nothing created it until now: `GET /v1/profile` answers `404` for an account
 * with no profile row, and a friend request cannot reach an account that has
 * none, because the route joins `profiles`. So an account without a display
 * name was invisible to friends, standings, and challenges.
 *
 * No email, location, or activity detail is part of a profile.
 */
export function ProfileIdentityScreen({
  api,
  onBack,
  onSaved,
  onIdentitySaved,
  onOpenPicture
}: {
  api: MobileApiClient;
  onBack: () => void;
  onSaved?: (profile: Profile) => void;
  onIdentitySaved?: (identity: IdentityResponse) => void;
  onOpenPicture?: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [state, setState] = useState<IdentityState>('loading');
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirmed, confirm } = useConfirm();
  const mounted = useRef(true);

  const load = useCallback(() => {
    setState('loading');
    void api
      .getProfile()
      .then((profile) => {
        if (!mounted.current) return;
        setDraft(profile.displayName);
        setState('ready');
      })
      .catch((error: unknown) => {
        if (!mounted.current) return;
        setState(identityErrorState(error));
      });
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const save = async () => {
    const validation = validateDisplayName(draft);
    if (!validation.ok) {
      setNotice(validation.message);
      return;
    }
    setBusy(true);
    try {
      const profile = await api.updateProfile({ displayName: validation.displayName });
      if (mounted.current) {
        setDraft(profile.displayName);
        setState('ready');
        setNotice('');
        confirm();
      }
      onSaved?.(profile);
    } catch (error) {
      setNotice(
        error instanceof AuthFailure && (error.kind === 'network' || error.kind === 'tls')
          ? 'Offline. Reconnect to save your name.'
          : 'Couldn’t save your name. Try again.'
      );
    }
    if (mounted.current) setBusy(false);
  };

  return (
    <>
      <BackHeader label="Your profile" onBack={onBack} prominent />
      <Text accessibilityLiveRegion="polite" style={styles.visuallyHidden}>
        {notice}
      </Text>
      {state === 'unset' && (
        <Text style={styles.settingsHint}>
          Set a name to receive friend requests and appear on boards.
        </Text>
      )}

      {notice !== '' && (
        <View style={styles.notice}>
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeCopy}>{notice}</Text>
          </View>
        </View>
      )}

      {state === 'loading' && <Text style={styles.rowDetail}>Loading your name.</Text>}

      {(state === 'ready' || state === 'unset') && (
        <SettingsGroup title="Your name">
          <View style={styles.settingStack}>
            <TextInput
              accessibilityLabel="Your name"
              autoCapitalize="words"
              maxLength={DISPLAY_NAME_MAX}
              onChangeText={setDraft}
              placeholder="Maya"
              placeholderTextColor={tokens.text.secondary}
              style={styles.input}
              value={draft}
            />
            <PrimaryButton
              accessibilityLabel="Save name"
              label={busy ? 'Saving…' : 'Save name'}
              disabled={busy}
              onPress={() => void save()}
              confirmed={confirmed}
            />
          </View>
        </SettingsGroup>
      )}

      {(state === 'offline' || state === 'error' || state === 'configuration') && (
        <View style={styles.notice}>
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>
              {state === 'configuration'
                ? 'Your name isn’t available right now. Try again later.'
                : state === 'offline'
                  ? 'Offline. Check your connection.'
                  : 'Couldn’t load your name.'}
            </Text>
            {state !== 'configuration' && (
              <Pressable
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                accessibilityLabel="Try again"
                onPress={load}
              >
                <Text style={styles.textButton}>Try again</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      <UsernameAndArea api={api} {...(onIdentitySaved ? { onSaved: onIdentitySaved } : {})} />
      {onOpenPicture ? (
        <SettingsGroup>
          <Setting label="Change picture" onPress={onOpenPicture} />
        </SettingsGroup>
      ) : null}
    </>
  );
}
