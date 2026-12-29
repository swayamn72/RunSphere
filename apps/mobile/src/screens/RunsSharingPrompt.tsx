import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { Text } from '../components/Text';
import { LEGAL_POLICY_VERSION } from '@runsphere/domain';
import type { MobileApiClient } from '../api-client';
import { PrimaryButton, Setting, SettingsGroup } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { legalLinks } from './legal-model';
import { AUDIENCE_OPTIONS, RUNS_HELP, type Audience } from './privacy-settings-model';
import {
  RUNS_PROMPT_AGREE,
  RUNS_PROMPT_LINES,
  RUNS_PROMPT_NOTE,
  RUNS_PROMPT_TITLE,
  UPDATED_PROMPT_LINES,
  UPDATED_PROMPT_NOTE,
  UPDATED_PROMPT_TITLE,
  LEGAL_LINKS_TITLE,
  agreeToRunsSharing,
  initialRunsAudience,
  type PromptApi
} from './runs-sharing-prompt-model';

/**
 * Agreeing to changed legal text: the one-time "Who sees your runs?" step
 * (M9 9.27) for runners who agreed before runs were visible, otherwise a
 * plain "We updated our terms". See `runs-sharing-prompt-model.ts`.
 */
export function RunsSharingPrompt({
  api,
  kind = 'runs',
  onDone,
  onSignOut
}: {
  api: PromptApi & Pick<MobileApiClient, 'legalPageUrl'>;
  kind?: 'runs' | 'updated';
  onDone: () => void;
  onSignOut: () => void;
}) {
  const runs = kind === 'runs';
  const styles = useAppStyles();
  const [current, setCurrent] = useState<Audience>('friends');
  const [chosen, setChosen] = useState<Audience>('friends');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const legal = legalLinks((page) => api.legalPageUrl(page));

  useEffect(() => {
    let active = true;
    void api
      .getPrivacySettings()
      .then((settings) => {
        if (!active) return;
        const start = initialRunsAudience(settings);
        setCurrent(start);
        setChosen(start);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);

  const agree = async () => {
    setBusy(true);
    setNotice('');
    const failure = await agreeToRunsSharing(api, LEGAL_POLICY_VERSION, chosen, current);
    setBusy(false);
    if (failure) setNotice(failure);
    else onDone();
  };

  return (
    <View accessibilityViewIsModal>
      {runs && <Text style={styles.eyebrow}>NEW: RUNS ON PROFILES</Text>}
      <Text accessibilityRole="header" style={styles.onboardingTitle}>
        {runs ? RUNS_PROMPT_TITLE : UPDATED_PROMPT_TITLE}
      </Text>
      {(runs ? RUNS_PROMPT_LINES : UPDATED_PROMPT_LINES).map((line) => (
        <Text key={line} style={styles.lead}>
          {line}
        </Text>
      ))}
      {runs && (
        <View style={styles.segmentedField}>
          <SegmentedChoice
            label="Runs"
            options={AUDIENCE_OPTIONS.map(({ value, label: words }) => ({
              key: value,
              label: words,
              accessibilityLabel: `Runs: ${words}`
            }))}
            selected={chosen}
            onChange={setChosen}
          />
        </View>
      )}
      {runs && <Text style={styles.lead}>{RUNS_HELP[chosen]}</Text>}
      {/* Full-height rows, grouped like Settings. They were stacked text links
          with enlarged touch areas, and Sign out's reached up into the last
          one: a tap on "Community guidelines" could sign the runner out. */}
      {legal.length > 0 && (
        <SettingsGroup title={LEGAL_LINKS_TITLE}>
          {legal.map((link) => (
            <Setting
              key={link.page}
              label={link.label}
              onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
            />
          ))}
        </SettingsGroup>
      )}
      <Text style={styles.legalPromptNote}>{runs ? RUNS_PROMPT_NOTE : UPDATED_PROMPT_NOTE}</Text>
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
          {notice}
        </Text>
      )}
      <PrimaryButton
        label={busy ? 'Saving…' : RUNS_PROMPT_AGREE}
        disabled={busy}
        onPress={() => void agree()}
      />
      <Pressable
        accessibilityRole="button"
        onPress={onSignOut}
        style={({ pressed }) => [styles.legalPromptSignOut, pressed && styles.buttonPressed]}
      >
        <Text style={styles.legalPromptSignOutText}>Sign out</Text>
      </Pressable>
    </View>
  );
}
