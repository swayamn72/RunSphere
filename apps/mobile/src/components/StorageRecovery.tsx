import { useState } from 'react';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import { Text } from './Text';
import { PrimaryButton } from './primitives';
import { useAppStyles } from './styles';
import { TEXT_TAP_SLOP } from './touch';

/**
 * Shown when the encrypted run data can't be opened. Trying again is always
 * offered. Starting fresh is offered only when this phone's key can't open the
 * file, and takes two taps because it deletes what is saved only here.
 */
export function StorageRecovery({
  canStartFresh,
  onRetry,
  onStartFresh
}: {
  canStartFresh: boolean;
  onRetry: () => void;
  onStartFresh: () => Promise<void>;
}) {
  const styles = useAppStyles();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const startFresh = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onStartFresh();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <View style={styles.loading}>
      <Text accessibilityRole="header" style={styles.onboardingTitle}>
        Secure storage unavailable
      </Text>
      <Text style={styles.lead}>
        TURFR couldn’t open the run data saved on this phone. Recording stays off to protect it.
      </Text>
      <PrimaryButton label="Try again" disabled={busy} onPress={onRetry} />
      {canStartFresh && !confirming ? (
        <>
          <Text style={styles.privateNote}>
            Moved to a new phone? Runs that were only on the old one can’t be opened here. Uploaded
            runs stay in your account.
          </Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={TEXT_TAP_SLOP}
            onPress={() => setConfirming(true)}
          >
            <Text style={styles.textButton}>Start fresh on this phone</Text>
          </Pressable>
        </>
      ) : null}
      {canStartFresh && confirming ? (
        <>
          <Text style={styles.privateNote}>
            This deletes the runs saved only on this phone. It can’t be undone.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete and start fresh"
            disabled={busy}
            hitSlop={TEXT_TAP_SLOP}
            onPress={() => void startFresh()}
          >
            <Text style={[styles.textButton, styles.destructive]}>
              {busy ? 'Starting fresh…' : 'Delete and start fresh'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Keep my data"
            disabled={busy}
            hitSlop={TEXT_TAP_SLOP}
            onPress={() => setConfirming(false)}
          >
            <Text style={styles.textButton}>Keep my data</Text>
          </Pressable>
        </>
      ) : null}
      {failed ? (
        <Text accessibilityLiveRegion="polite" style={styles.privateNote}>
          That didn’t work. Nothing else changed. Try again, or reinstall TURFR.
        </Text>
      ) : null}
    </View>
  );
}
