import { useState } from 'react';
import * as Location from 'expo-location';
import { Linking, Pressable, Switch, View } from 'react-native';
import { Text } from '../components/Text';
import { ProfilePhoto } from '../components/ProfilePhoto';
import { chooseProfilePhoto } from '../profile-photo';
import { initialSetupDraft, type SetupDraft } from '../onboarding';
import type { MobileApiClient } from '../api-client';
import { PrimaryButton, StepHeader } from '../components/primitives';
import { FormHeading } from '../components/FormHeading';
import { useAppStyles } from '../components/styles';
import {
  AUDIENCE_OPTIONS,
  PROFILE_HELP,
  RUNS_ALWAYS_CUT,
  RUNS_HELP
} from './privacy-settings-model';

export function OnboardingSocialStep({
  api,
  enableNotifications,
  initialDraft = initialSetupDraft,
  onProgress,
  onDone
}: {
  api: Pick<MobileApiClient, 'savePrivacySettings' | 'updateProfile'>;
  enableNotifications?: () => Promise<boolean>;
  initialDraft?: SetupDraft;
  onProgress?: (draft: SetupDraft) => Promise<void>;
  onDone: () => void | Promise<void>;
}) {
  const styles = useAppStyles();
  const [draft, setDraft] = useState(initialDraft);
  const { page, audience, runsAudience, trimStartFinish } = draft;
  const [photo, setPhoto] = useState<string>();
  const [locationGranted, setLocationGranted] = useState(false);
  const [notificationsGranted, setNotificationsGranted] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const updateDraft = (fields: Partial<SetupDraft>) => {
    const next = { ...draft, ...fields };
    setDraft(next);
    void onProgress?.(next).catch(() => undefined);
  };
  const setPage = (page: SetupDraft['page']) => updateDraft({ page });

  const runAction = async (action: () => Promise<void>, errorMessage: string) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch {
      setNotice(errorMessage);
    } finally {
      setBusy(false);
    }
  };

  const allowLocation = () =>
    runAction(async () => {
      const current = await Location.getForegroundPermissionsAsync();
      if (!current.granted && !current.canAskAgain) {
        await Linking.openSettings();
        return;
      }
      const permission = current.granted
        ? current
        : await Location.requestForegroundPermissionsAsync();
      setLocationGranted(permission.granted);
      if (!permission.granted)
        setNotice('Location is off. You can turn it on when you start a run.');
    }, 'Couldn’t check location. Try again or continue.');

  const allowNotifications = () =>
    runAction(async () => {
      const granted = await enableNotifications?.();
      setNotificationsGranted(granted === true);
      if (!granted)
        setNotice('Notifications are off. You can turn them on later in your phone settings.');
    }, 'Couldn’t check notifications. Try again or continue.');

  const finish = (includePhoto = true) =>
    runAction(async () => {
      await api.savePrivacySettings({
        profileVisibility: audience,
        runsVisibility: runsAudience,
        trimStartFinish,
        searchable: audience !== 'only_me',
        nameOnGround: audience === 'everyone'
      });
      if (includePhoto && photo) await api.updateProfile({ photo });
      await onDone();
    }, 'Couldn’t save your choices. Try again.');

  const runs = page === 'runs';
  const selected = runs ? runsAudience : audience;
  if (page === 'photo') {
    return (
      <View>
        <Text style={styles.fieldLabel}>Step 4 of 7</Text>
        <FormHeading branded title="Add a profile photo" />
        <View style={styles.formPanel}>
          <Text style={styles.lead}>People who can see your profile can see this photo.</Text>
          {photo && (
            <View style={styles.bigAvatar}>
              <ProfilePhoto photo={photo} />
            </View>
          )}
          {notice !== '' && (
            <Text style={styles.rowDetail} accessibilityLiveRegion="polite">
              {notice}
            </Text>
          )}
          <PrimaryButton
            label={photo ? 'Choose another photo' : 'Choose photo'}
            disabled={busy}
            onPress={() =>
              void runAction(async () => {
                const chosen = await chooseProfilePhoto();
                if (chosen) setPhoto(chosen);
              }, 'Couldn’t use that photo. Choose another or skip for now.')
            }
          />
          <PrimaryButton
            label={photo ? 'Continue' : 'Skip for now'}
            disabled={busy}
            onPress={() => {
              setNotice('');
              setPage('permissions');
            }}
          />
          {photo && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setPhoto(undefined)}
            >
              <Text style={styles.textButton}>Remove photo</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }
  return (
    <View>
      {page === 'permissions' ? (
        <>
          <StepHeader
            step="Step 5 of 7"
            onBack={() => {
              if (!busy) {
                setNotice('');
                setPage('photo');
              }
            }}
          />
          <FormHeading branded title="Record runs and get updates" />
          <View style={styles.formPanel}>
            <Text style={styles.lead}>
              Precise location draws your run. GPS points are encrypted on your phone and kept by
              TURFR for up to 30 days after upload.
            </Text>
            <PrimaryButton
              label={locationGranted ? 'Location on' : 'Allow location'}
              disabled={busy || locationGranted}
              onPress={() => void allowLocation()}
            />
            {enableNotifications && (
              <>
                <Text style={styles.lead}>Get run updates and alerts from your crew.</Text>
                <PrimaryButton
                  label={notificationsGranted ? 'Notifications on' : 'Allow notifications'}
                  disabled={busy || notificationsGranted}
                  onPress={() => void allowNotifications()}
                />
              </>
            )}
            {notice !== '' && (
              <Text style={styles.rowDetail} accessibilityLiveRegion="polite">
                {notice}
              </Text>
            )}
            <PrimaryButton
              label="Continue"
              disabled={busy}
              onPress={() => {
                setNotice('');
                setPage('profile');
              }}
            />
          </View>
        </>
      ) : (
        <>
          <StepHeader
            step={runs ? 'Step 7 of 7' : 'Step 6 of 7'}
            onBack={() => {
              if (busy) return;
              setNotice('');
              setPage(runs ? 'profile' : 'permissions');
            }}
          />
          <FormHeading
            branded
            title={runs ? 'Who can see your runs?' : 'Who can see your profile?'}
          />
          <View style={styles.formPanel}>
            <View
              style={styles.segmented}
              accessibilityRole="radiogroup"
              accessibilityLabel={runs ? 'Runs' : 'Profile'}
            >
              {AUDIENCE_OPTIONS.map(({ value, label }) => (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected === value }}
                  accessibilityLabel={label}
                  disabled={busy}
                  onPress={() => updateDraft(runs ? { runsAudience: value } : { audience: value })}
                  style={[styles.segment, selected === value && styles.segmentActive]}
                >
                  <Text
                    style={[styles.segmentText, selected === value && styles.segmentTextActive]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.lead}>
              {runs ? `${RUNS_HELP[selected]} ${RUNS_ALWAYS_CUT}` : PROFILE_HELP[selected]}
            </Text>
            {runs && (
              <View style={styles.privacyRow}>
                <View style={styles.flexCopy}>
                  <Text style={styles.rowTitle}>Hide start and finish</Text>
                  <Text style={styles.rowDetail}>
                    Hide the first and last 200 m of each shared route.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Hide start and finish"
                  value={trimStartFinish}
                  disabled={busy}
                  onValueChange={(trimStartFinish) => updateDraft({ trimStartFinish })}
                />
              </View>
            )}
            {notice !== '' && (
              <Text style={styles.rowDetail} accessibilityLiveRegion="polite">
                {notice}
              </Text>
            )}
            {notice !== '' && runs && photo && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void finish(false)}
              >
                <Text style={styles.textButton}>Finish without photo</Text>
              </Pressable>
            )}
            <PrimaryButton
              label={runs ? 'Continue to TURFR' : 'Continue'}
              disabled={busy}
              onPress={() => {
                if (runs) void finish();
                else setPage('runs');
              }}
            />
          </View>
        </>
      )}
    </View>
  );
}
