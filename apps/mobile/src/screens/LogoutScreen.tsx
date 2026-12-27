import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PrimaryButton } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';

/** Leave account screens inaccessible until local cleanup actually completes. */
export function LogoutScreen({
  clearAccountId,
  start,
  onComplete
}: {
  clearAccountId: string | null;
  start: (accountId: string | null) => Promise<void>;
  onComplete: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let active = true;
    void start(clearAccountId).then(
      () => {
        if (active) onComplete();
      },
      () => {
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
    };
  }, [clearAccountId, failed, start, onComplete]);

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.screen, { backgroundColor: tokens.background.canvas }]}
    >
      <View style={styles.loading}>
        {failed ? (
          <>
            <Text accessibilityRole="alert" style={styles.onboardingTitle}>
              Logout incomplete
            </Text>
            <Text style={styles.lead}>
              TURFR could not clear your account data on this phone. Try again before sharing your
              phone.
            </Text>
            <PrimaryButton label="Try again" onPress={() => setFailed(false)} />
          </>
        ) : (
          <Text accessibilityLiveRegion="polite" style={styles.onboardingTitle}>
            Logging out…
          </Text>
        )}
      </View>
    </SafeAreaView>
  );
}
