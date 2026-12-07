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
  Run: 'runner',
  Social: 'social',
  Profile: 'profile'
} as const;

export function TabBar({
  activeTab,
  onChange,
  turf = false
}: {
  activeTab: Tab;
  onChange: (tab: Tab) => void;
  turf?: boolean;
}) {
  const { tokens } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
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
      {tabs.map((tab) => {
        const selected = activeTab === tab;
        const startRun = turf && tab === 'Run';
        return (
          <Pressable
            key={tab}
            onPress={() => onChange(tab)}
            accessibilityRole={startRun ? 'button' : 'tab'}
            accessibilityLabel={startRun ? 'Start Run' : tab}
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
      })}
    </View>
  );
}

const createStyles = (tokens: ReturnType<typeof useAppTheme>['tokens']) =>
  StyleSheet.create({
    nav: {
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
    pressed: {
      opacity: 0.74,
      transform: [{ scale: 0.94 }]
    }
  });
