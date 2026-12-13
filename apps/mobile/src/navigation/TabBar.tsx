import { useMemo } from 'react';
import { radius, space, typeScale } from '@runsphere/ui';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { tabs, type Tab } from './types';
import { TutorialTarget } from '../components/TutorialTarget';

import { NavigationIcon } from '../components/NavigationIcon';

const tabIcons = {
  Home: 'home',
  Map: 'map',
  Social: 'social',
  Profile: 'profile'
} as const satisfies Record<Tab, string>;

/** Run sits between the two halves of the bar. */
const RUN_POSITION = tabs.length / 2;
/**
 * As large as the dock takes without growing much: screens reserve a fixed
 * space for it, and Android drops taps on anything drawn outside it.
 */
const RUN_SIZE = 52;

export function TabBar({
  activeTab,
  onChange,
  onStartRun
}: {
  activeTab: Tab;
  onChange: (tab: Tab) => void;
  onStartRun: () => void;
}) {
  const { tokens } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const destination = (tab: Tab) => {
    const selected = activeTab === tab;
    return (
      <Pressable
        key={tab}
        onPress={() => onChange(tab)}
        accessibilityRole="tab"
        accessibilityLabel={tab}
        accessibilityState={{ selected }}
        style={({ pressed }) => [styles.navItem, pressed && styles.pressed]}
      >
        <TutorialTarget id={`tab-${tab.toLowerCase()}`} style={styles.target}>
          <View style={[styles.iconWell, selected && styles.selectedWell]}>
            <NavigationIcon
              name={tabIcons[tab]}
              color={selected ? tokens.text.accent : tokens.text.primary}
            />
            <Text numberOfLines={1} style={[styles.label, selected && styles.selectedLabel]}>
              {tab}
            </Text>
          </View>
        </TutorialTarget>
      </Pressable>
    );
  };
  return (
    <View
      style={[
        styles.nav,
        {
          bottom: insets.bottom + space.xs,
          left: Math.max(insets.left, space.md),
          right: Math.max(insets.right, space.md)
        }
      ]}
      accessibilityRole="tablist"
    >
      {tabs.slice(0, RUN_POSITION).map(destination)}
      <Pressable
        onPress={onStartRun}
        accessibilityRole="button"
        accessibilityLabel="Start run"
        style={({ pressed }) => [styles.runItem, pressed && styles.pressed]}
      >
        {/* Only the circle is the target, so the tour's ring hugs it. */}
        <TutorialTarget id="tab-run">
          <View style={styles.runCircle}>
            <NavigationIcon name="runner" color={tokens.text.onSelected} size={28} />
          </View>
        </TutorialTarget>
      </Pressable>
      {tabs.slice(RUN_POSITION).map(destination)}
    </View>
  );
}

const createStyles = (tokens: ReturnType<typeof useAppTheme>['tokens']) =>
  StyleSheet.create({
    nav: {
      alignItems: 'center',
      backgroundColor: tokens.background.surfaceRaised,
      borderColor: tokens.border.strong,
      borderRadius: radius.card,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      padding: space.xs,
      position: 'absolute'
    },
    navItem: {
      flex: 1,
      justifyContent: 'center',
      minHeight: 48
    },
    target: { marginHorizontal: space.xxs },
    iconWell: {
      alignItems: 'center',
      gap: space.xxs,
      justifyContent: 'center',
      minHeight: 48,
      paddingVertical: space.xs
    },
    selectedWell: {
      backgroundColor: tokens.zone.ownedFill,
      borderRadius: radius.control
    },
    label: {
      color: tokens.text.primary,
      fontSize: typeScale.overline.size,
      fontWeight: '600',
      maxWidth: '100%'
    },
    selectedLabel: { color: tokens.text.accent, fontWeight: '700' },
    runItem: {
      alignItems: 'center',
      flex: 1,
      justifyContent: 'center',
      minHeight: RUN_SIZE
    },
    // `brand.lime`, not `action.primary`, which is near-black in the light
    // theme. The hairline gives lime an edge on the white dock.
    runCircle: {
      alignItems: 'center',
      backgroundColor: tokens.brand.lime,
      borderColor: tokens.border.strong,
      borderRadius: radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      height: RUN_SIZE,
      justifyContent: 'center',
      width: RUN_SIZE
    },
    pressed: {
      opacity: 0.74,
      transform: [{ scale: 0.94 }]
    }
  });
