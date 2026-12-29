import { useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { HOME_AREAS } from '@runsphere/domain';
import type { MobileApiClient } from '../api-client';
import { Chevron } from '../components/Chevron';
import { ChoiceSheet } from '../components/ChoiceSheet';
import { PrimaryButton } from '../components/primitives';
import { SegmentedChoice } from '../components/SegmentedTabs';
import { FormHeading } from '../components/FormHeading';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { failureMessage } from '../failure-copy';
import {
  AUDIENCE_OPTIONS,
  PROFILE_HELP,
  RUNS_ALWAYS_CUT,
  RUNS_HELP,
  type Audience
} from './privacy-settings-model';
import { TEXT_TAP_SLOP } from '../components/touch';

type Api = Pick<MobileApiClient, 'savePrivacySettings' | 'saveIdentity' | 'createPrivacyZone'>;

/** The phone's current position, or undefined when permission is refused. */
export type CaptureLocation = () => Promise<{ latitude: number; longitude: number } | undefined>;

/**
 * Sign-up's "Who can see you" step (ADR-0014, SI.4): profile visibility with
 * Everyone pre-selected, who sees your runs with Friends pre-selected (ADR-0015,
 * M9 9.27), an optional area, and the offer to hide home or work from routes. Nothing here blocks: every choice can be changed later in
 * Privacy & visibility, and a failed save still lets the runner continue.
 */
export function OnboardingSocialStep({
  api,
  captureLocation,
  onDone
}: {
  api: Api;
  captureLocation: CaptureLocation;
  onDone: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [audience, setAudience] = useState<Audience>('everyone');
  const [runsAudience, setRunsAudience] = useState<Audience>('friends');
  const [area, setArea] = useState<string>();
  const [showAreas, setShowAreas] = useState(false);
  const [zoneNote, setZoneNote] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const hideHome = async () => {
    setBusy(true);
    try {
      const center = await captureLocation();
      if (!center) {
        setZoneNote('Location is off. Add a zone later in Location & safety.');
      } else {
        await api.createPrivacyZone({ name: 'Home', center });
        setZoneNote('Done. Anything within 200 m of here stays off your maps and Turf.');
      }
    } catch (error) {
      setZoneNote(failureMessage(error, "Couldn't save that. You can add it later in settings."));
    }
    setBusy(false);
  };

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
      if (area) await api.saveIdentity({ homeArea: area });
    } catch (error) {
      setNotice(failureMessage(error, "Couldn't save that now. You can change it in settings."));
    }
    setBusy(false);
    onDone();
  };

  return (
    <View>
      <Text style={styles.fieldLabel}>Step 2 of 3</Text>
      <FormHeading branded title="Who can see you?" />
      <View style={styles.formPanel}>
        <View style={styles.segmentedField}>
          <SegmentedChoice
            label="Profile"
            options={AUDIENCE_OPTIONS.map(({ value, label: words }) => ({
              key: value,
              label: words,
              accessibilityLabel: `Profile: ${words}`
            }))}
            selected={audience}
            onChange={setAudience}
          />
        </View>
        <Text style={styles.lead}>{PROFILE_HELP[audience]}</Text>

        <Text style={styles.fieldLabel}>Who sees your runs</Text>
        <View style={styles.segmentedField}>
          <SegmentedChoice
            label="Runs"
            options={AUDIENCE_OPTIONS.map(({ value, label: words }) => ({
              key: value,
              label: words,
              accessibilityLabel: `Runs: ${words}`
            }))}
            selected={runsAudience}
            onChange={setRunsAudience}
          />
        </View>
        <Text style={styles.lead}>{`${RUNS_HELP[runsAudience]} ${RUNS_ALWAYS_CUT}`}</Text>

        <Text style={styles.fieldLabel}>Your area (optional)</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose your area"
          onPress={() => setShowAreas(true)}
          style={({ pressed }) => [styles.pickerField, pressed && styles.buttonPressed]}
        >
          <Text style={area ? styles.pickerFieldText : styles.pickerFieldPlaceholder}>
            {area ?? 'Pick a neighbourhood'}
          </Text>
          <Chevron direction="forward" size={16} color={tokens.text.secondary} />
        </Pressable>
        <ChoiceSheet
          visible={showAreas}
          title="Your area"
          options={HOME_AREAS}
          selected={area}
          noneLabel="No area"
          optionLabel={(name) => `Set your area to ${name}`}
          onPick={setArea}
          onClose={() => setShowAreas(false)}
        />

        <Text style={styles.fieldLabel}>Hide your home or work</Text>
        <Text style={styles.lead}>
          Hide the area within 200 m of your current location from routes and Turf.
        </Text>
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          accessibilityLabel="Hide 200 metres around where I am now"
          disabled={busy}
          onPress={() => void hideHome()}
        >
          <Text style={styles.link}>Hide where I am now</Text>
        </Pressable>
        {zoneNote !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
            {zoneNote}
          </Text>
        )}
        {notice !== '' && <Text style={styles.rowDetail}>{notice}</Text>}

        <PrimaryButton
          label={busy ? 'Saving…' : 'Continue'}
          disabled={busy}
          onPress={() => void finish()}
        />
        <Text style={styles.privateNote}>You can change these choices in Settings.</Text>
      </View>
    </View>
  );
}
