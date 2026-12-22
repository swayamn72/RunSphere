import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import type { AchievementStatus } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { BackHeader, SettingsGroup } from '../components/primitives';
import { AchievementArt } from '../components/ProgressionArtwork';
import { useAppStyles } from '../components/styles';
import {
  achievementRows,
  achievementsErrorState,
  achievementsState,
  achievementsStatusMessage,
  achievementsSummary,
  syncFailureNotice,
  syncNotice,
  type AchievementsRemoteState
} from './achievements-model';
import { TEXT_TAP_SLOP } from '../components/touch';

/**
 * Achievements (milestone 2.9). The list and its earned state are read from
 * the server. Rewards never affect the rankings (ADR-0005).
 */
export function AchievementsScreen({
  api,
  onBack,
  onSessionExpired
}: {
  api: MobileApiClient;
  onBack: () => void;
  onSessionExpired: () => void;
}) {
  const styles = useAppStyles();
  const [achievements, setAchievements] = useState<readonly AchievementStatus[]>([]);
  const [state, setState] = useState<AchievementsRemoteState>('loading');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const sessionExpirationHandled = useRef(false);

  const load = useCallback(() => {
    const requestGeneration = ++generation.current;
    setState('loading');
    void api
      .getAchievements()
      .then((next) => {
        if (!mounted.current || requestGeneration !== generation.current) return;
        setAchievements(next);
        setState(achievementsState(next));
      })
      .catch((error: unknown) => {
        if (!mounted.current || requestGeneration !== generation.current) return;
        const next = achievementsErrorState(error);
        setState(next);
        if (next === 'session-expired' && !sessionExpirationHandled.current) {
          sessionExpirationHandled.current = true;
          onSessionExpired();
        }
      });
  }, [api, onSessionExpired]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  /** Idempotent: the server awards, so pressing this twice changes nothing. */
  const check = async () => {
    setBusy(true);
    try {
      const result = await api.syncAchievements();
      setNotice(syncNotice(result.newlyAwarded));
      load();
    } catch (error) {
      setNotice(syncFailureNotice(error));
    }
    if (mounted.current) setBusy(false);
  };

  const rows = achievementRows(achievements);

  return (
    <>
      <BackHeader label="Achievements" onBack={onBack} prominent />
      <Text accessibilityLiveRegion="polite" style={styles.visuallyHidden}>
        {achievementsStatusMessage(state, notice, achievements)}
      </Text>
      {notice !== '' && (
        <View style={styles.notice}>
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeCopy}>{notice}</Text>
          </View>
        </View>
      )}

      {state === 'loading' && <Text style={styles.rowDetail}>Loading achievements.</Text>}

      {state === 'ready' && (
        <SettingsGroup title={achievementsSummary(achievements)}>
          {rows.map((row) => (
            <View
              key={row.key}
              accessible
              accessibilityLabel={row.accessibilityLabel}
              style={[styles.settingStack, styles.achievementRow]}
            >
              <View style={[styles.tierBadge, !row.earned && styles.settingDisabled]}>
                <AchievementArt achievementKey={row.key} />
              </View>
              <View style={styles.flexCopy}>
                <Text style={styles.rowTitle}>{row.title}</Text>
                {row.description ? <Text style={styles.rowDetail}>{row.description}</Text> : null}
                <Text style={row.earned ? styles.eyebrow : styles.rowDetail}>
                  {row.statusLabel}
                </Text>
              </View>
            </View>
          ))}
        </SettingsGroup>
      )}

      {state === 'empty' && <Text style={styles.rowDetail}>No achievements available.</Text>}

      {(state === 'ready' || state === 'empty') && (
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          accessibilityLabel="Check for new achievements"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => void check()}
        >
          <Text style={styles.textButton}>{busy ? 'Checking…' : 'Check for new achievements'}</Text>
        </Pressable>
      )}

      {(state === 'offline' || state === 'error' || state === 'configuration') && (
        <View style={styles.notice}>
          <Text style={styles.noticeIcon}>i</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeTitle}>
              {achievementsStatusMessage(state, '', achievements)}
            </Text>
            {state !== 'configuration' && (
              <Pressable
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                accessibilityLabel="Try again"
                onPress={load}
              >
                <Text style={styles.textButton}>Try again</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </>
  );
}
