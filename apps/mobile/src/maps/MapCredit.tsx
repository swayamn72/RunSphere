import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Pressable } from '../components/Pressable';
import { radius, space } from '@runsphere/ui';
import { Icon } from '../components/Icon';
import { Text } from '../components/Text';
import { TEXT_TAP_SLOP } from '../components/touch';
import { useAppTheme } from '../theme/theme';
import { assertAttributionFontSize, attributionFontSize } from './map-model';

/** How long the credit reads in full before it folds into the small "i". */
export const CREDIT_OPEN_MS = 5_000;

/**
 * The map data credit. OpenStreetMap's licence needs it reachable on every map,
 * so it folds away instead of going: open for a moment, then an "i" that brings
 * it back.
 */
export function MapCredit({ credit, bottom }: { credit: string; bottom: number }) {
  const { tokens } = useAppTheme();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setOpen(false), CREDIT_OPEN_MS);
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Map attribution: ${credit}`}
      accessibilityState={{ expanded: open }}
      hitSlop={TEXT_TAP_SLOP}
      onPress={() => setOpen(!open)}
      style={[styles.credit, { backgroundColor: tokens.map.scrim, bottom }]}
    >
      {open ? (
        <Text maxFontSizeMultiplier={1.3} style={[styles.text, { color: tokens.map.controlText }]}>
          {credit}
        </Text>
      ) : (
        <Icon name="info" color={tokens.map.controlText} size={16} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  credit: {
    borderRadius: radius.control,
    left: space.sm,
    maxWidth: '72%',
    paddingHorizontal: 6,
    paddingVertical: space.xs,
    position: 'absolute'
  },
  text: { fontSize: assertAttributionFontSize(attributionFontSize), lineHeight: 16 }
});
