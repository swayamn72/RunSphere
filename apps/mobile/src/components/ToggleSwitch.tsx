import { Platform, Switch, type SwitchProps } from 'react-native';
import { useAppTheme } from '../theme/theme';

/**
 * The phone's own switch in TURFR's colours. Android's thumb is dark on lime,
 * as Material does it; iPhone's thumb is always white, so its track is the
 * deeper green that white shows up on.
 */
export function ToggleSwitch(props: Omit<SwitchProps, 'trackColor' | 'thumbColor'>) {
  const { tokens } = useAppTheme();
  if (Platform.OS === 'ios')
    return (
      <Switch
        {...props}
        trackColor={{ false: tokens.border.subtle, true: tokens.status.success }}
      />
    );
  return (
    <Switch
      {...props}
      thumbColor={props.value ? tokens.text.onSelected : tokens.text.secondary}
      trackColor={{ false: tokens.border.subtle, true: tokens.brand.lime }}
    />
  );
}
