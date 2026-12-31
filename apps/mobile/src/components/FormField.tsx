import { useState, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { radius, space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { AnimatedIconSwap } from './AnimatedIconSwap';
import { Icon } from './Icon';
import type { IconName } from './lucide-icons';
import { Pressable } from './Pressable';
import { Text, TextInput } from './Text';

type Field = Omit<
  ComponentProps<typeof TextInput>,
  'accessibilityLabel' | 'placeholderTextColor' | 'style'
> & {
  /** Read out, and shown in the empty field unless `placeholder` says otherwise. */
  label: string;
};

/** One field of a sign-in or sign-up card: an icon, and the label inside while it's empty. */
export function FormField({
  icon,
  label,
  placeholder = label,
  trailing,
  ...input
}: Field & {
  icon: IconName;
  trailing?: ReactNode;
}) {
  const { tokens } = useAppTheme();
  return (
    <View
      style={[
        styles.field,
        { backgroundColor: tokens.background.surfaceInset, borderColor: tokens.border.subtle }
      ]}
    >
      <View style={styles.icon}>
        <Icon name={icon} color={tokens.text.secondary} size={20} />
      </View>
      <TextInput
        {...input}
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={tokens.text.secondary}
        style={[styles.input, { color: tokens.text.primary }]}
      />
      {trailing}
    </View>
  );
}

export function PasswordField(field: Omit<Field, 'label'>) {
  const { tokens } = useAppTheme();
  const [shown, setShown] = useState(false);
  return (
    <FormField
      autoCapitalize="none"
      autoCorrect={false}
      {...field}
      icon="lock"
      label="Password"
      secureTextEntry={!shown}
      trailing={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shown ? 'Hide password' : 'Show password'}
          onPress={() => setShown((visible) => !visible)}
          style={styles.reveal}
        >
          <AnimatedIconSwap name={shown ? 'eye-off' : 'eye'} color={tokens.text.secondary} />
        </Pressable>
      }
    />
  );
}

/** What is wrong, under the field or the card it belongs to. */
export function FormError({ children }: { children: string | undefined }) {
  const { tokens } = useAppTheme();
  if (!children) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.error, { color: tokens.text.danger }]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  field: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space.md,
    marginTop: space.md,
    minHeight: 56,
    paddingLeft: space.lg
  },
  icon: { flexShrink: 0, width: 20 },
  input: {
    alignSelf: 'stretch',
    flex: 1,
    fontSize: 15,
    minHeight: 54,
    minWidth: 0,
    paddingRight: space.md
  },
  reveal: { alignItems: 'center', height: 54, justifyContent: 'center', width: 54 },
  error: { fontSize: 14, fontWeight: '600', lineHeight: 20, marginTop: space.sm }
});
