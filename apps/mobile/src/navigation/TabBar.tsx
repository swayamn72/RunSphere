import { useMemo } from 'react';
import { radius, space, typeScale } from '@runsphere/ui';
import { StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { tabs, type Tab } from './types';
import { TutorialTarget } from '../components/TutorialTarget';

import { NavigationIcon } from '../components/NavigationIcon';

import { tabIcons } from './tab-style';

export function TabBar({ activeTab, onChange }: { activeTab: Tab; onChange: (tab: Tab) => void }) {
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
            <Text
              maxFontSizeMultiplier={1.5}
              numberOfLines={1}
              style={[styles.label, selected && styles.selectedLabel]}
            >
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
      {tabs.map(destination)}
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
    pressed: {
      opacity: 0.74,
      transform: [{ scale: 0.94 }]
    }
  });
