import { View } from 'react-native';
import { useAppTheme } from '../theme/theme';
import { Text } from './Text';
import { TurfrMark } from './TurfrMark';
import { useAppStyles } from './styles';

/** The logo and the name, side by side. */
export function Brand() {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  return (
    <>
      <TurfrMark color={tokens.brand.lime} />
      <Text style={styles.wordmark}>TURFR</Text>
    </>
  );
}

export function FormHeading({
  title,
  description,
  branded = false
}: {
  title: string;
  description?: string;
  branded?: boolean;
}) {
  const styles = useAppStyles();
  return (
    <>
      {branded && (
        <View style={styles.formBrand}>
          <Brand />
        </View>
      )}
      <Text accessibilityRole="header" style={styles.formHeading}>
        {title}
      </Text>
      {description && <Text style={styles.lead}>{description}</Text>}
    </>
  );
}
