import { StyleSheet, View } from 'react-native';
import { radius, space, typeScale } from '@runsphere/ui';
import { FormHeading } from '../components/FormHeading';
import { GoButton } from '../components/GoButton';
import { Icon } from '../components/Icon';
import { Pressable } from '../components/Pressable';
import { StepHeader } from '../components/primitives';
import { Text } from '../components/Text';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { TEXT_TAP_SLOP } from '../components/touch';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { PreviewMap } from './PreviewMap';

/**
 * Sign-up's last step, and the only one after signing in: location, and whether
 * shared routes lose their ends. How long GPS data is kept is said in Privacy &
 * visibility, not here.
 */
export function OnboardingLocationStep({
  step,
  hideEnds,
  runsPrivate,
  locationOn,
  onHideEnds,
  onBack,
  onContinue,
  onSkip
}: {
  step: string;
  hideEnds: boolean;
  /** Step 2 left the runs to them alone, so nobody sees a route yet. */
  runsPrivate: boolean;
  locationOn: boolean;
  onHideEnds: (value: boolean) => void;
  onBack: () => void;
  onContinue: () => void;
  onSkip: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const label = runsPrivate ? 'What others would see' : 'What others see';
  return (
    <View>
      <StepHeader step={step} onBack={onBack} />
      <FormHeading title="Map your runs" />
      <Text style={styles.lead}>
        {locationOn
          ? 'Location is on. You’ll see your route as you run.'
          : 'Turn on location to see your route as you run.'}
      </Text>
      <View
        style={[
          local.card,
          { backgroundColor: tokens.background.surfaceRaised, borderColor: tokens.border.subtle }
        ]}
      >
        <View
          accessible
          accessibilityLabel={`${label}: ${hideEnds ? 'your route without its start and finish' : 'your whole route'}.`}
          style={local.preview}
        >
          <Text style={[local.label, { color: tokens.text.secondary }]}>{label}</Text>
          <PreviewMap route={hideEnds ? 'trimmed' : 'whole'} />
        </View>
        <View style={local.row}>
          <View style={styles.flexCopy}>
            <Text style={styles.rowTitle}>Hide start and finish</Text>
            <Text style={styles.rowDetail}>Others won’t see the first and last 200 m.</Text>
          </View>
          <ToggleSwitch
            accessibilityLabel="Hide start and finish"
            value={hideEnds}
            onValueChange={onHideEnds}
          />
        </View>
      </View>
      <View style={local.facts}>
        <View style={local.row}>
          <Icon name="lock" size={20} color={tokens.text.accent} />
          <Text style={[local.fact, { color: tokens.text.primary }]}>
            Works with your screen locked
          </Text>
        </View>
        <View style={local.row}>
          <Icon name="flag" size={20} color={tokens.text.accent} />
          <Text style={[local.fact, { color: tokens.text.primary }]}>Stops when you finish</Text>
        </View>
      </View>
      {/* App Review 5.1.1(iv): the button before the system's own prompt says
          Continue, not Allow, and leads to it. Declining there still leads
          into the app. */}
      <GoButton label="Continue" onPress={onContinue} />
      {!locationOn && (
        <Pressable hitSlop={TEXT_TAP_SLOP} accessibilityRole="button" onPress={onSkip}>
          <Text style={styles.textButton}>Continue without location</Text>
        </Pressable>
      )}
    </View>
  );
}

const local = StyleSheet.create({
  card: { borderRadius: radius.sheet, borderWidth: 1, gap: space.lg, padding: space.lg },
  preview: { gap: space.md },
  label: { fontSize: typeScale.caption.size, fontWeight: '600' },
  row: { alignItems: 'center', flexDirection: 'row', gap: space.md },
  facts: { gap: space.md, marginVertical: space.xl, paddingHorizontal: space.xs },
  fact: { flex: 1, fontSize: typeScale.body.size }
});
