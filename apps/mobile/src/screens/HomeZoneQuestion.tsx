import * as Location from 'expo-location';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { PrimaryButton } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import type { MobileApiClient } from '../api-client';
import {
  HOME_ZONE_FAILED,
  HOME_ZONE_IMPRECISE,
  HOME_ZONE_LEAD,
  HOME_ZONE_MAX_ASKS,
  HOME_ZONE_NO,
  HOME_ZONE_TITLE,
  HOME_ZONE_TURF,
  HOME_ZONE_YES,
  shouldAskHomeZone,
  type HomeZoneStore
} from '../home-zone-model';
import { getRecordingLocationPermissionState } from '../location-permission';

const POSITION_TIMEOUT_MS = 10_000;

export interface HomeZoneGate {
  api: Pick<MobileApiClient, 'listPrivacyZones' | 'createPrivacyZone'>;
  store: HomeZoneStore;
  accountId: string;
  onCancel: () => void;
}

/** Indoors a position can take forever; the runner must get an answer. */
const currentPosition = async () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('position timed out')), POSITION_TIMEOUT_MS);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

/**
 * Asks once, before the run starts, whether to hide home (ADR-0029). `children`
 * is the run's own start, mounted only when the question is out of the way, so
 * the GPS check and the route never begin under it. It's told whether location
 * was already asked for here, so the runner doesn't get the same prompt twice.
 */
export function HomeZoneQuestion({
  api,
  store,
  accountId,
  onCancel,
  children
}: HomeZoneGate & { children: (locationAsked: boolean) => ReactNode }) {
  const styles = useAppStyles();
  const [step, setStep] = useState<'checking' | 'ask' | 'saving' | 'start'>('checking');
  const [notice, setNotice] = useState('');
  const [locationAsked, setLocationAsked] = useState(false);
  const mounted = useRef(true);
  // One check per start: the parent hands in new objects on every render.
  const gate = useRef({ api, store, accountId });

  useEffect(() => {
    mounted.current = true;
    const { api: client, store: saved, accountId: account } = gate.current;
    const check = async () => {
      if (!(await shouldAskHomeZone(client, saved, account)) || !mounted.current) return false;
      // Without precise location "Yes, hide it" could only fail, so that comes
      // first. If they say no, the run's own start explains what's missing.
      const allowed = await Location.getForegroundPermissionsAsync();
      if (getRecordingLocationPermissionState(allowed) === 'precise') return true;
      if (!mounted.current) return false;
      const answer = await Location.requestForegroundPermissionsAsync();
      if (mounted.current) setLocationAsked(true);
      return getRecordingLocationPermissionState(answer) === 'precise';
    };
    void check()
      .catch(() => false)
      .then((ask) => {
        if (mounted.current) setStep(ask ? 'ask' : 'start');
      });
    return () => {
      mounted.current = false;
    };
  }, []);

  const hide = async () => {
    setStep('saving');
    setNotice('');
    let problem = '';
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (getRecordingLocationPermissionState(permission) !== 'precise') {
        problem = HOME_ZONE_IMPRECISE;
      } else {
        const { coords } = await currentPosition();
        // Cancelled while we waited: they never saw it saved, so don't.
        if (!mounted.current) return;
        await api.createPrivacyZone({
          name: 'Home',
          center: { latitude: coords.latitude, longitude: coords.longitude }
        });
        await store.save(accountId, HOME_ZONE_MAX_ASKS);
      }
    } catch {
      problem = HOME_ZONE_FAILED;
    }
    if (!mounted.current) return;
    setNotice(problem);
    setStep(problem ? 'ask' : 'start');
  };

  const skip = async () => {
    setStep('start');
    await store.save(accountId, (await store.answered(accountId)) + 1);
  };

  if (step === 'start') return children(locationAsked);
  if (step === 'checking')
    return (
      <Text accessibilityRole="header" style={styles.runSectionTitle}>
        Starting your run
      </Text>
    );
  const saving = step === 'saving';
  return (
    <View style={styles.runDetailActions}>
      <Text accessibilityRole="header" style={styles.runSectionTitle}>
        {HOME_ZONE_TITLE}
      </Text>
      <Text style={styles.rowDetail}>{HOME_ZONE_LEAD}</Text>
      <Text style={styles.rowDetail}>{HOME_ZONE_TURF}</Text>
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
          {notice}
        </Text>
      )}
      <PrimaryButton
        label={saving ? 'Hiding…' : HOME_ZONE_YES}
        accessibilityLabel={HOME_ZONE_YES}
        disabled={saving}
        onPress={() => void hide()}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={HOME_ZONE_NO}
        disabled={saving}
        style={styles.secondaryButton}
        onPress={() => void skip()}
      >
        <Text style={styles.secondaryText}>{HOME_ZONE_NO}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Cancel run"
        style={styles.secondaryButton}
        onPress={onCancel}
      >
        <Text style={styles.secondaryText}>Cancel</Text>
      </Pressable>
    </View>
  );
}
