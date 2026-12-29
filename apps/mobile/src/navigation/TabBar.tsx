import { space } from '@runsphere/ui';
import { StyleSheet, View } from 'react-native';
import { CrewAvatar } from '../components/CrewMascot';
import { Pressable } from '../components/Pressable';
import { NavigationIcon } from '../components/NavigationIcon';
import { TutorialTarget } from '../components/TutorialTarget';
import { pickedCrew } from '../crew';
import { useGlass } from '../theme/use-glass';
import { TabBarFrame } from './TabBarFrame';
import { tabIcons } from './tab-style';
import { tabs, type Tab } from './types';

/**
 * Icons only, in one floating capsule on every tab (ADR-0026). A soft pill and
 * a filled icon mark the open tab. Profile shows the runner's own mascot once
 * they have picked one. Each tab keeps its name for screen readers.
 */
export function TabBar({
  activeTab,
  avatarKey,
  onChange
}: {
  activeTab: Tab;
  avatarKey?: string | undefined;
  onChange: (tab: Tab) => void;
}) {
  const { bar } = useGlass();
  const character = pickedCrew(avatarKey);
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
            style={({ pressed }) => [styles.navItem, pressed && styles.pressed]}
          >
            <TutorialTarget id={`tab-${tab.toLowerCase()}`}>
              <View style={[styles.item, selected && { backgroundColor: bar.selected }]}>
                {tab === 'Profile' && character ? (
                  <CrewAvatar character={character} size={30} />
                ) : (
                  <NavigationIcon
                    name={tabIcons[tab]}
                    color={bar.icon}
                    size={26}
                    solid={selected}
                  />
                )}
              </View>
            </TutorialTarget>
          </Pressable>
        );
      })}
    </TabBarFrame>
  );
}

const styles = StyleSheet.create({
  navItem: { flex: 1, justifyContent: 'center' },
  item: {
    alignItems: 'center',
    // Half the height, not `radius.pill`: Android drew this one square with 999.
    borderRadius: 26,
    height: 52,
    justifyContent: 'center',
    marginHorizontal: space.xxs,
    overflow: 'hidden'
  },
  pressed: { opacity: 0.74, transform: [{ scale: 0.94 }] }
});
