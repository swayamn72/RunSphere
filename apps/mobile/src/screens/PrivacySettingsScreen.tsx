import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/Text';
import type { PrivacySettings, PrivacySettingsUpdate } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { BackHeader, Setting, SettingsGroup } from '../components/primitives';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { useAppStyles } from '../components/styles';
import { ToggleSwitch } from '../components/ToggleSwitch';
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
  type ToggleCopy
} from './privacy-settings-model';

type Api = Pick<MobileApiClient, 'getPrivacySettings' | 'savePrivacySettings'>;

/**
 * Privacy & visibility (ADR-0014, SI.5): every control the server enforces,
 * on one screen, runs first. The username and area live on "Your profile". Each change saves on its own;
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
  const [settings, setSettings] = useState<PrivacySettings>();
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void api
      .getPrivacySettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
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

  return (
    <>
      <BackHeader label="Privacy & visibility" onBack={onBack} prominent />
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.settingsHint}>
          {notice}
        </Text>
      )}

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

      <SettingsGroup title="Your profile">
        <View style={styles.settingBlock}>
          <Text style={styles.rowTitle}>Who can see your profile</Text>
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

      <SettingsGroup title="Turf and leaderboards">
        {[...TOGGLES.turf, ...TOGGLES.boards].map(toggleRow)}
      </SettingsGroup>

      <Text style={styles.settingsHint}>{NEVER_SHARED}</Text>
      <Text style={styles.settingsHint}>{LOCATION_KEPT}</Text>
    </>
  );
}
