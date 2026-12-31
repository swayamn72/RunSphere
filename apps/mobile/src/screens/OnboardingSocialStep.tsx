import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { space } from '@runsphere/ui';
import type { MobileApiClient } from '../api-client';
import { FormError } from '../components/FormField';
import { GoButton } from '../components/GoButton';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { Text } from '../components/Text';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { FAILURE_COPY, failureMessage } from '../failure-copy';
import { useAppTheme } from '../theme/theme';
import {
  AUDIENCE_OPTIONS,
  RUNS_HELP,
  runsCappedNote,
  type Audience
} from './privacy-settings-model';
import { SignUpCard } from './SignUpCard';

type Api = Pick<MobileApiClient, 'savePrivacySettings'>;

/**
 * Sign-up's last step (ADR-0014, ADR-0036): who sees your profile, with
 * Everyone pre-selected, who sees your runs, with Friends pre-selected
 * (ADR-0015), and whether routes lose their ends. Home area lives in Settings
 * and hiding home is asked at the first run (ADR-0029). The step only moves on
 * once the choices are saved: a new account starts public, so continuing past a
 * failed save could leave a private runner visible.
 */
export function OnboardingSocialStep({ api, onDone }: { api: Api; onDone: () => void }) {
  const { tokens } = useAppTheme();
  const [audience, setAudience] = useState<Audience>('everyone');
  const [runsAudience, setRunsAudience] = useState<Audience>('friends');
  const [hideEnds, setHideEnds] = useState(false);
  const [busy, setBusy] = useState(false);
  // `busy` only shows after a redraw; this stops a second tap before it.
  const saving = useRef(false);
  const [notice, setNotice] = useState('');

  const finish = async () => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      // Only public profiles start named on Turf. Only me also turns off search.
      await api.savePrivacySettings({
        profileVisibility: audience,
        runsVisibility: runsAudience,
        searchable: audience !== 'only_me',
        nameOnGround: audience === 'everyone',
        trimStartFinish: hideEnds
      });
    } catch (error) {
      const reason = failureMessage(error, 'Try again.');
      setNotice(
        `Couldn't save your choices. ${reason === FAILURE_COPY.offline ? 'Check your connection and try again.' : reason}`
      );
      return;
    } finally {
      saving.current = false;
      setBusy(false);
    }
    onDone();
  };

  const choice = (label: string, selected: Audience, onChange: (next: Audience) => void) => (
    <SegmentedChoice
      label={label}
      options={AUDIENCE_OPTIONS.map(({ value, label: words }) => ({
        key: value,
        label: words,
        accessibilityLabel: `${label}: ${words}`
      }))}
      selected={selected}
      onChange={(next) => {
        if (!saving.current) onChange(next);
      }}
      disabled={busy}
    />
  );

  const label = [styles.label, { color: tokens.text.primary }];
  const help = [styles.help, { color: tokens.text.secondary }];
  return (
    // No back arrow: the account already exists by now.
    <SignUpCard
      step="visibility"
      title="Who can see you?"
      pose="hide"
      action={
        <GoButton
          label={busy ? 'Saving…' : notice === '' ? 'Continue' : 'Try again'}
          disabled={busy}
          onPress={() => void finish()}
        />
      }
      note={
        <Text style={[styles.note, { color: tokens.text.secondary }]}>
          You can change this in Settings.
        </Text>
      }
    >
      <Text style={label}>Your profile</Text>
      {choice('Profile', audience, setAudience)}

      <Text style={label}>Your runs</Text>
      {choice('Runs', runsAudience, setRunsAudience)}
      <Text accessibilityLiveRegion="polite" style={[help, styles.under]}>
        {runsCappedNote(audience, runsAudience) ?? RUNS_HELP[runsAudience]}
      </Text>

      <View style={styles.row}>
        <View style={styles.words}>
          <Text style={[styles.rowTitle, { color: tokens.text.primary }]}>
            Hide start and finish
          </Text>
          <Text style={help}>Hides the first and last 200 m.</Text>
        </View>
        <ToggleSwitch
          accessibilityLabel="Hide start and finish"
          disabled={busy}
          value={hideEnds}
          onValueChange={(next) => {
            if (!saving.current) setHideEnds(next);
          }}
        />
      </View>
      <FormError>{notice || undefined}</FormError>
    </SignUpCard>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 15, fontWeight: '700', marginBottom: space.sm, marginTop: space.lg },
  help: { fontSize: 14, lineHeight: 20 },
  under: { marginTop: space.sm },
  row: { alignItems: 'center', flexDirection: 'row', gap: space.md, marginTop: space.lg },
  words: { flex: 1 },
  rowTitle: { fontSize: 15, fontWeight: '700' },
  note: { fontSize: 14 }
});
