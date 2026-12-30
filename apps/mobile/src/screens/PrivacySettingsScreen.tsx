import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text, TextInput } from '../components/Text';
import type {
  IdentityResponse,
  PrivacySettings,
  PrivacySettingsUpdate
} from '@runsphere/contracts';
import { HOME_AREAS } from '@runsphere/domain';
import type { MobileApiClient } from '../api-client';
import { Chevron } from '../components/Chevron';
import { ChoiceSheet } from '../components/ChoiceSheet';
import { BackHeader, Setting, SettingsGroup } from '../components/primitives';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { useAppStyles } from '../components/styles';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { useAppTheme } from '../theme/theme';
import { failureMessage } from '../failure-copy';
import {
  AUDIENCE_OPTIONS,
  LOCATION_KEPT,
  NEVER_SHARED,
  PROFILE_HELP,
  REQUESTS_FROM_OPTIONS,
  RUNS_ALWAYS_CUT,
  RUNS_HELP,
  TOGGLES,
  applyChange,
  saveFailureMessage,
  usernameHint,
  type ToggleCopy
} from './privacy-settings-model';
import { TEXT_TAP_SLOP } from '../components/touch';

type Api = Pick<
  MobileApiClient,
  'getPrivacySettings' | 'savePrivacySettings' | 'getIdentity' | 'saveIdentity'
>;

/**
 * Privacy & visibility (ADR-0014, SI.5): username, home area and every
 * control the server enforces, on one screen. Each change saves on its own;
 * a failed save puts the previous value back.
 */
export function PrivacySettingsScreen({
  api,
  onBack,
  onOpenSafety
}: {
  api: Api;
  onBack: () => void;
  onOpenSafety?: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [settings, setSettings] = useState<PrivacySettings>();
  const [identity, setIdentity] = useState<IdentityResponse>();
  const [username, setUsername] = useState('');
  const [choosingArea, setChoosingArea] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([api.getPrivacySettings(), api.getIdentity()])
      .then(([loaded, who]) => {
        if (!active) return;
        setSettings(loaded);
        setIdentity(who);
        setUsername(who.username);
      })
      .catch((error: unknown) => {
        if (active) setNotice(failureMessage(error, "Couldn't load your settings. Try again."));
      });
    return () => {
      active = false;
    };
  }, [api]);

  const change = async (update: PrivacySettingsUpdate) => {
    if (!settings) return;
    const before = settings;
    setSettings(applyChange(settings, update));
    try {
      setSettings(await api.savePrivacySettings(update));
      setNotice('');
    } catch (error) {
      setSettings(before);
      setNotice(saveFailureMessage(error));
    }
  };

  const saveUsername = async () => {
    try {
      const saved = await api.saveIdentity({ username });
      setIdentity(saved);
      setUsername(saved.username);
      setNotice(`You're @${saved.username} now.`);
    } catch (error) {
      setNotice(failureMessage(error, "Couldn't save that username. Try another."));
    }
  };

  /** Shown at once, like every other choice here, and put back if it can't be saved. */
  const saveArea = async (homeArea: string | undefined) => {
    if (!identity) return;
    const before = identity;
    const next = { ...identity };
    if (homeArea) next.homeArea = homeArea;
    else delete next.homeArea;
    setIdentity(next);
    try {
      setIdentity(await api.saveIdentity({ homeArea: homeArea ?? null }));
      setNotice('');
    } catch (error) {
      setIdentity(before);
      setNotice(failureMessage(error, "Couldn't save your area. Try again."));
    }
  };

  const toggleRow = (toggle: ToggleCopy) => (
    <View key={toggle.key} style={[styles.setting, styles.settingGap]}>
      <View style={styles.flexCopy}>
        <Text style={styles.rowTitle}>{toggle.label}</Text>
        <Text style={styles.rowDetail}>{toggle.help}</Text>
      </View>
      <ToggleSwitch
        accessibilityLabel={toggle.label}
        value={settings?.[toggle.key] ?? false}
        disabled={!settings}
        onValueChange={(value) => void change({ [toggle.key]: value })}
      />
    </View>
  );

  const choice = <T extends string>(
    label: string,
    options: readonly { value: T; label: string }[],
    selected: T | undefined,
    onPick: (value: T) => void
  ) => (
    <SegmentedChoice
      fit
      label={label}
      options={options.map((option) => ({
        key: option.value,
        label: option.label,
        accessibilityLabel: `${label}: ${option.label}`
      }))}
      selected={selected}
      onChange={onPick}
    />
  );

  const hint = usernameHint(username);

  return (
    <>
      <BackHeader label="Privacy & visibility" onBack={onBack} prominent />
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {notice}
        </Text>
      )}

      <SettingsGroup title="You">
        <View style={styles.settingBlock}>
          <Text style={styles.rowTitle}>Username</Text>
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
          {identity &&
          username.trim().replace(/^@/, '').toLowerCase() !== identity.username &&
          !hint ? (
            <Pressable
              hitSlop={TEXT_TAP_SLOP}
              accessibilityRole="button"
              onPress={() => void saveUsername()}
            >
              <Text style={styles.link}>Save username</Text>
            </Pressable>
          ) : null}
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

      <SettingsGroup title="Who can see you">
        <View style={styles.settingBlock}>
          <Text style={styles.rowTitle}>Profile</Text>
          {choice(
            'Profile',
            AUDIENCE_OPTIONS,
            settings?.profileVisibility,
            (value) => void change({ profileVisibility: value })
          )}
          {settings ? (
            <Text style={styles.rowDetail}>{PROFILE_HELP[settings.profileVisibility]}</Text>
          ) : null}
        </View>
        {TOGGLES.discovery.map(toggleRow)}
        <View style={styles.settingBlock}>
          <Text style={styles.rowTitle}>Who can send you friend requests</Text>
          {choice(
            'Friend requests',
            REQUESTS_FROM_OPTIONS,
            settings?.friendRequestsFrom,
            (value) => void change({ friendRequestsFrom: value })
          )}
        </View>
      </SettingsGroup>

      <SettingsGroup title="Your runs">
        <View style={styles.settingBlock}>
          <Text style={styles.rowTitle}>Who can see your runs</Text>
          {choice(
            'Runs',
            AUDIENCE_OPTIONS,
            settings?.runsVisibility,
            (value) => void change({ runsVisibility: value })
          )}
          <Text style={styles.rowDetail}>
            {`${RUNS_HELP[settings?.runsVisibility ?? 'friends']} ${RUNS_ALWAYS_CUT}`}
          </Text>
        </View>
        {TOGGLES.runs.map(toggleRow)}
        {onOpenSafety ? (
          <Setting label="Hidden places & safety contacts" onPress={onOpenSafety} />
        ) : null}
      </SettingsGroup>

      <SettingsGroup title="Turf">{TOGGLES.turf.map(toggleRow)}</SettingsGroup>
      <SettingsGroup title="Leaderboards">{TOGGLES.boards.map(toggleRow)}</SettingsGroup>

      <Text style={styles.settingsHint}>{NEVER_SHARED}</Text>
      <Text style={styles.settingsHint}>{LOCATION_KEPT}</Text>
    </>
  );
}
