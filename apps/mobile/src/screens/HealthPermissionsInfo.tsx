import { Linking, View } from 'react-native';
import { PrimaryButton, Setting } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import {
  HEALTH_PERMISSIONS_DONE,
  HEALTH_PERMISSIONS_LINES,
  HEALTH_PERMISSIONS_TITLE,
  READ_PRIVACY_NOTICE
} from './health-permissions-model';

/**
 * The screen Health Connect opens to say why TURFR asks for access
 * (`health-permissions-model.ts`). The privacy notice link shows only when
 * the build knows where the notice lives, as in Settings.
 */
export function HealthPermissionsInfo({
  privacyUrl,
  onClose,
  openUrl = (url) => Linking.openURL(url)
}: {
  privacyUrl: string | undefined;
  onClose: () => void;
  openUrl?: (url: string) => Promise<unknown>;
}) {
  const styles = useAppStyles();
  return (
    <View>
      <Text accessibilityRole="header" style={styles.onboardingTitle}>
        {HEALTH_PERMISSIONS_TITLE}
      </Text>
      {HEALTH_PERMISSIONS_LINES.map((line) => (
        <Text key={line} style={styles.lead}>
          {line}
        </Text>
      ))}
      {privacyUrl ? (
        <Setting
          label={READ_PRIVACY_NOTICE}
          onPress={() => void openUrl(privacyUrl).catch(() => undefined)}
        />
      ) : null}
      <PrimaryButton label={HEALTH_PERMISSIONS_DONE} onPress={onClose} />
    </View>
  );
}
