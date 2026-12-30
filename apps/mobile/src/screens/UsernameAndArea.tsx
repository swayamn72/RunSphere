import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { IdentityResponse } from '@runsphere/contracts';
import { HOME_AREAS } from '@runsphere/domain';
import type { MobileApiClient } from '../api-client';
import { Chevron } from '../components/Chevron';
import { ChoiceSheet } from '../components/ChoiceSheet';
import { Pressable } from '../components/Pressable';
import { SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text, TextInput } from '../components/Text';
import { TEXT_TAP_SLOP } from '../components/touch';
import { failureMessage } from '../failure-copy';
import { useAppTheme } from '../theme/theme';
import { usernameHint } from './privacy-settings-model';

/**
 * The @username and home area (ADR-0014), beside the runner's name on "Your
 * profile". The area saves as soon as it is picked, and goes back to the old
 * one if it can't be saved.
 */
export function UsernameAndArea({
  api,
  onSaved
}: {
  api: Pick<MobileApiClient, 'getIdentity' | 'saveIdentity'>;
  onSaved?: (identity: IdentityResponse) => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [identity, setIdentity] = useState<IdentityResponse>();
  const [username, setUsername] = useState('');
  const [choosingArea, setChoosingArea] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void api
      .getIdentity()
      .then((who) => {
        if (!active) return;
        setIdentity(who);
        setUsername(who.username);
      })
      .catch((error: unknown) => {
        if (active) setNotice(failureMessage(error, "Couldn't load your username. Try again."));
      });
    return () => {
      active = false;
    };
  }, [api]);

  const saveUsername = async () => {
    try {
      const saved = await api.saveIdentity({ username });
      setIdentity(saved);
      setUsername(saved.username);
      setNotice(`You're @${saved.username} now.`);
      onSaved?.(saved);
    } catch (error) {
      setNotice(failureMessage(error, "Couldn't save that username. Try another."));
    }
  };

  /** Shown at once, and put back if it can't be saved. */
  const saveArea = async (homeArea: string | undefined) => {
    if (!identity) return;
    const before = identity;
    const next = { ...identity };
    if (homeArea) next.homeArea = homeArea;
    else delete next.homeArea;
    setIdentity(next);
    try {
      const saved = await api.saveIdentity({ homeArea: homeArea ?? null });
      setIdentity(saved);
      setNotice('');
      onSaved?.(saved);
    } catch (error) {
      setIdentity(before);
      setNotice(failureMessage(error, "Couldn't save your area. Try again."));
    }
  };

  const hint = usernameHint(username);
  const changed =
    identity !== undefined && username.trim().replace(/^@/, '').toLowerCase() !== identity.username;

  return (
    <SettingsGroup title="Username and area">
      <View style={styles.settingBlock}>
        <TextInput
          accessibilityLabel="Your username"
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setUsername}
          placeholder="@username"
          placeholderTextColor={tokens.text.secondary}
          style={styles.input}
          value={username}
        />
        {hint ? <Text style={styles.rowDetail}>{hint}</Text> : null}
        {changed && !hint ? (
          <Pressable
            hitSlop={TEXT_TAP_SLOP}
            accessibilityRole="button"
            onPress={() => void saveUsername()}
          >
            <Text style={styles.link}>Save username</Text>
          </Pressable>
        ) : null}
        {notice !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
            {notice}
          </Text>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose your area"
        onPress={() => setChoosingArea(true)}
        style={({ pressed }) => [
          styles.setting,
          styles.settingGap,
          pressed && styles.buttonPressed
        ]}
      >
        <View style={styles.flexCopy}>
          <Text style={styles.rowTitle}>Your area</Text>
          <Text style={styles.rowDetail}>Optional. Pick a neighbourhood, not your street.</Text>
        </View>
        <View style={[styles.settingTrail, styles.settingTrailFit]}>
          <Text style={styles.settingValue}>{identity?.homeArea ?? 'Not set'}</Text>
          <Chevron direction="forward" size={16} color={tokens.text.secondary} />
        </View>
      </Pressable>
      <ChoiceSheet
        visible={choosingArea}
        title="Your area"
        options={HOME_AREAS}
        selected={identity?.homeArea}
        noneLabel="No area"
        optionLabel={(area) => `Set your area to ${area}`}
        onPick={(area) => void saveArea(area)}
        onClose={() => setChoosingArea(false)}
      />
    </SettingsGroup>
  );
}
