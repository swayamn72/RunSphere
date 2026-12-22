import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pressable } from './Pressable';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { BottomSheet } from './BottomSheet';
import { Icon } from './Icon';
import { Text } from './Text';

/**
 * One choice out of a long list, in the app's own sheet, so opening it never
 * pushes the screen around. For two to four short choices use
 * `SegmentedChoice`, which needs no opening at all.
 */
export function ChoiceSheet({
  visible,
  title,
  options,
  selected,
  noneLabel,
  optionLabel = (option) => option,
  onPick,
  onClose
}: {
  visible: boolean;
  title: string;
  options: readonly string[];
  selected: string | undefined;
  /** The first row, for choosing nothing. */
  noneLabel: string;
  /** What a screen reader says for an option. */
  optionLabel?: (option: string) => string;
  onPick: (option: string | undefined) => void;
  onClose: () => void;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const row = (option: string | undefined, label: string, spoken: string) => {
    const checked = option === selected;
    return (
      <Pressable
        key={label}
        accessibilityRole="radio"
        accessibilityState={{ checked }}
        accessibilityLabel={spoken}
        onPress={() => {
          onClose();
          if (!checked) onPick(option);
        }}
        style={({ pressed }) => [
          styles.row,
          checked && styles.rowChecked,
          pressed && styles.rowPressed
        ]}
      >
        <Text style={[styles.label, checked && styles.labelChecked]}>{label}</Text>
        {checked && <Icon name="check" size={20} color={tokens.text.onSelected} />}
      </Pressable>
    );
  };
  return (
    <BottomSheet visible={visible} title={title} onClose={onClose}>
      <View accessibilityRole="radiogroup" accessibilityLabel={title}>
        {row(undefined, noneLabel, noneLabel)}
        {options.map((option) => row(option, option, optionLabel(option)))}
      </View>
    </BottomSheet>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    row: {
      alignItems: 'center',
      borderRadius: radius.control,
      flexDirection: 'row',
      gap: space.md,
      justifyContent: 'space-between',
      minHeight: 48,
      paddingHorizontal: space.md
    },
    rowChecked: { backgroundColor: t.action.selected },
    rowPressed: { opacity: 0.6 },
    label: { color: t.text.primary, flex: 1, fontSize: 15 },
    labelChecked: { color: t.text.onSelected, fontWeight: '600' }
  });
