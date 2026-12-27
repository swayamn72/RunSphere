import { useMemo } from 'react';
import { radius, space, typeScale } from '@runsphere/ui';
import { Pressable, StyleSheet, View } from 'react-native';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import { TutorialTarget } from '../components/TutorialTarget';
import { useAppTheme } from '../theme/theme';
import { selectionShape, TabBarFrame } from './TabBarFrame';
import { tabIcons } from './tab-style';
import { tabs, type Tab } from './types';

export function TabBar({ activeTab, onChange }: { activeTab: Tab; onChange: (tab: Tab) => void }) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  return (
    <TabBarFrame>
      {tabs.map((tab) => {
        const selected = activeTab === tab;
        return (
          <Pressable
            key={tab}
            onPress={() => onChange(tab)}
            accessibilityRole="tab"
            accessibilityLabel={tab}
            accessibilityState={{ selected }}
            android_ripple={{ borderless: true, color: tokens.scrim.subtle, radius: 40 }}
            style={({ pressed }) => [
              styles.navItem,
              pressed && selectionShape === 'item' && styles.pressed
            ]}
          >
            <TutorialTarget id={`tab-${tab.toLowerCase()}`} style={styles.target}>
              <View
                style={[styles.item, selected && selectionShape === 'item' && styles.selectedItem]}
              >
                <View
                  style={
                    selectionShape === 'icon' && [styles.iconPill, selected && styles.selectedPill]
                  }
                >
                  <NavigationIcon
                    name={tabIcons[tab]}
                    color={selected ? tokens.text.accent : tokens.text.primary}
                    solid={selected}
                  />
                </View>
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
      })}
    </TabBarFrame>
  );
}

const createStyles = (tokens: ReturnType<typeof useAppTheme>['tokens']) =>
  StyleSheet.create({
    navItem: { flex: 1, justifyContent: 'center', minHeight: 48 },
    target: { marginHorizontal: space.xxs },
    item: {
      alignItems: 'center',
      gap: space.xxs,
      justifyContent: 'center',
      minHeight: 52,
      paddingVertical: space.xs
    },
    selectedItem: { backgroundColor: tokens.zone.ownedFill, borderRadius: radius.pill },
    iconPill: {
      alignItems: 'center',
      // Half the height, not `radius.pill`: Android drew this one square with 999.
      borderRadius: 15,
      height: 30,
      justifyContent: 'center',
      overflow: 'hidden',
      width: 60
    },
    selectedPill: { backgroundColor: tokens.zone.ownedFill },
    label: {
      color: tokens.text.primary,
      fontSize: typeScale.overline.size,
      fontWeight: '600',
      maxWidth: '100%'
    },
    selectedLabel: { color: tokens.text.accent, fontWeight: '700' },
    pressed: { opacity: 0.74, transform: [{ scale: 0.94 }] }
  });
