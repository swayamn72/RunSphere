import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '../components/Text';
import type { MobileApiClient } from '../api-client';
import { GoButton } from '../components/GoButton';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { FormHeading } from '../components/FormHeading';
import { useAppStyles } from '../components/styles';
import { failureMessage } from '../failure-copy';
import { AUDIENCE_OPTIONS, RUNS_HELP, type Audience } from './privacy-settings-model';
import { VisibilityPreview } from './VisibilityPreview';
import { runsCappedNote, runsReach } from './visibility-preview-model';

type Api = Pick<MobileApiClient, 'savePrivacySettings'>;

/**
 * Sign-up's "Who can see you" step (ADR-0014, SI.4): profile visibility with
 * Everyone pre-selected and who sees your runs with Friends pre-selected
 * (ADR-0015, M9 9.27), over a preview that changes with them. Home area lives
 * in Settings and hiding home is asked at the first run (ADR-0029). Nothing
 * here blocks: both choices can be changed later in Privacy & visibility, and
 * a failed save still lets the runner continue.
 */
export function OnboardingSocialStep({
  api,
  name,
  username,
  avatarKey,
  onDone
}: {
  api: Api;
  name: string;
  username: string;
  avatarKey?: string | undefined;
  /** Told who the runs reach, for the preview on the next step. */
  onDone: (runs: Audience) => void;
}) {
  const styles = useAppStyles();
  const [audience, setAudience] = useState<Audience>('everyone');
  const [runsAudience, setRunsAudience] = useState<Audience>('friends');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const finish = async () => {
    setBusy(true);
    try {
      // A public profile shows its name on held ground; friends-only and
      // only-me profiles start anonymous there and out of search (ADR-0014).
      await api.savePrivacySettings({
        profileVisibility: audience,
        runsVisibility: runsAudience,
        searchable: audience !== 'only_me',
        nameOnGround: audience === 'everyone'
      });
    } catch (error) {
      setNotice(failureMessage(error, "Couldn't save that now. You can change it in settings."));
    }
    setBusy(false);
    onDone(runsReach(audience, runsAudience));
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
      onChange={onChange}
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
      <VisibilityPreview
        name={name}
        username={username}
        avatarKey={avatarKey}
        profile={audience}
        runs={runsAudience}
      />

      <Text style={styles.audienceLabel}>Your profile</Text>
      {choice('Profile', audience, setAudience)}

      <Text style={styles.audienceLabel}>Your runs</Text>
      {choice('Runs', runsAudience, setRunsAudience)}
      <Text accessibilityLiveRegion="polite" style={styles.audienceHelp}>
        {runsCappedNote(audience, runsAudience) ?? RUNS_HELP[runsAudience]}
      </Text>

      {notice !== '' && <Text style={styles.rowDetail}>{notice}</Text>}
      <GoButton
        label={busy ? 'Saving…' : 'Continue'}
        disabled={busy}
        onPress={() => void finish()}
      />
      <Text style={styles.audienceNote}>You can change this in Settings.</Text>
    </View>
  );
}
