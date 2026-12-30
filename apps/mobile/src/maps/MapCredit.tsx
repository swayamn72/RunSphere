import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import { StyleSheet } from 'react-native';
import { radius, space } from '@runsphere/ui';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { TEXT_TAP_SLOP } from '../components/touch';
import { useAppTheme } from '../theme/theme';
import { resolveMapRenderPlan } from './map-config';
import { assertAttributionFontSize, attributionFontSize } from './map-model';

/** OpenStreetMap's own rule for how long a credit stays before it may go by itself. */
export const CREDIT_OPEN_MS = 5_000;

/** Where the licence stays easy to find once the credit has gone (Settings links here). */
export const MAP_LICENCE_URL = 'https://www.openstreetmap.org/copyright';

// The tour can navigate between tabs. No map underneath it should spend the
// session's five seconds before the runner can actually see the credit.
export const MapCreditCovered = createContext(false);
let credited = false;
const listeners = new Set<() => void>();
const setCredited = (next: boolean) => {
  credited = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The map data credit's words, or undefined when no map provider is set. */
export const mapCreditText = (): string | undefined => {
  const plan = resolveMapRenderPlan();
  return plan.kind === 'provider' ? plan.provider.attribution : undefined;
};

/**
 * The map data credit, once each time the app starts (ADR-0031). OpenStreetMap's
 * licence needs people to see it, not to see it on every map: Home shows it for
 * five seconds, and after that no map does. A map opened sooner, such as a run
 * picked up after a restart, shows it instead.
 */
export function MapCredit({
  credit = mapCreditText(),
  bottom
}: {
  credit?: string;
  bottom: number;
}) {
  const { tokens } = useAppTheme();
  const done = useSyncExternalStore(subscribe, () => credited);
  const covered = useContext(MapCreditCovered);
  const shown = Boolean(credit) && !done && !covered;
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setCredited(true), CREDIT_OPEN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  if (!shown) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Map data: ${credit}. Dismiss`}
      hitSlop={TEXT_TAP_SLOP}
      onPress={() => setCredited(true)}
      style={[styles.credit, { backgroundColor: tokens.map.scrim, bottom }]}
    >
      <Text maxFontSizeMultiplier={1.3} style={[styles.text, { color: tokens.map.controlText }]}>
        {credit}
      </Text>
    </Pressable>
  );
}

/** For tests only: as if the app had just started. */
export const resetMapCredit = (): void => setCredited(false);

const styles = StyleSheet.create({
  credit: {
    borderRadius: radius.control,
    left: space.lg,
    maxWidth: '80%',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    position: 'absolute'
  },
  text: { fontSize: assertAttributionFontSize(attributionFontSize), lineHeight: 16 }
});
