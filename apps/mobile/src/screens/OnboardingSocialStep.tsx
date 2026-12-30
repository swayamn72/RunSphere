import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/Text';
import type { MobileApiClient } from '../api-client';
import { GoButton } from '../components/GoButton';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { FormHeading } from '../components/FormHeading';
import { useAppStyles } from '../components/styles';
import { FAILURE_COPY, failureMessage } from '../failure-copy';
import { AUDIENCE_OPTIONS, RUNS_HELP, type Audience } from './privacy-settings-model';
import { VisibilityPreview } from './VisibilityPreview';
import { runsCappedNote } from './visibility-preview-model';

type Api = Pick<MobileApiClient, 'savePrivacySettings'>;

/** Both choices as picked, before the profile caps who the runs reach. */
export interface SocialChoices {
  profile: Audience;
  runs: Audience;
}

/**
 * Sign-up's "Who can see you" step (ADR-0014, SI.4): profile visibility with
 * Everyone pre-selected and who sees your runs with Friends pre-selected
 * (ADR-0015, M9 9.27), over a preview that changes with them. Home area lives
 * in Settings and hiding home is asked at the first run (ADR-0029). The step
 * only moves on once the choices are saved: a new account starts public, so
 * continuing past a failed save could leave a private runner visible.
 */
export function OnboardingSocialStep({
  api,
  name,
  username,
  avatarKey,
  initial,
  onDone
}: {
  api: Api;
  name: string;
  username: string;
  avatarKey?: string | undefined;
  /** What was picked last time, when coming back from the next step. */
  initial?: SocialChoices | undefined;
  onDone: (choices: SocialChoices) => void;
}) {
  const styles = useAppStyles();
  const [audience, setAudience] = useState<Audience>(initial?.profile ?? 'everyone');
  const [runsAudience, setRunsAudience] = useState<Audience>(initial?.runs ?? 'friends');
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
        nameOnGround: audience === 'everyone'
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
    onDone({ profile: audience, runs: runsAudience });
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

  return (
    <View>
      {/* No back arrow: the account already exists by now. */}
      <View style={styles.stepHeader}>
        <View style={styles.backSpacer} />
        <Text style={styles.stepText}>Step 2 of 3</Text>
        <View style={styles.backSpacer} />
      </View>
      <FormHeading title="Who can see you?" />
      {/* After a failed save, "What others see" would claim something unconfirmed. */}
      {notice === '' && (
        <VisibilityPreview
          name={name}
          username={username}
          avatarKey={avatarKey}
          profile={audience}
          runs={runsAudience}
        />
      )}

      <Text style={styles.audienceLabel}>Your profile</Text>
      {choice('Profile', audience, setAudience)}

      <Text style={styles.audienceLabel}>Your runs</Text>
      {choice('Runs', runsAudience, setRunsAudience)}
      <Text accessibilityLiveRegion="polite" style={styles.audienceHelp}>
        {runsCappedNote(audience, runsAudience) ?? RUNS_HELP[runsAudience]}
      </Text>

      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          {notice}
        </Text>
      )}
      <GoButton
        label={busy ? 'Saving…' : notice === '' ? 'Continue' : 'Try again'}
        disabled={busy}
        onPress={() => void finish()}
      />
      <Text style={styles.audienceNote}>You can change this in Settings.</Text>
    </View>
  );
}
