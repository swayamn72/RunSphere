import { space } from '@runsphere/ui';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CrewAvatar } from '../components/CrewMascot';
import { Pressable } from '../components/Pressable';
import { NavigationIcon } from '../components/NavigationIcon';
import { TutorialTarget } from '../components/TutorialTarget';
import { pickedCrew } from '../crew';
import { useGlass } from '../theme/use-glass';
import { TabBarFrame } from './TabBarFrame';
import { DOCK_HEIGHT, tabBarPosition } from './dock';
import { tabIcons } from './tab-style';
import { tabs, type Tab } from './types';

/**
 * Icons only, in one floating capsule on every tab (ADR-0026). A soft pill and
 * a filled icon mark the open tab. Profile shows the runner's own mascot once
 * they have picked one. Each tab keeps its name for screen readers. `onStart`
 * adds the round start button beside the capsule (ADR-0030).
 */
export function TabBar({
  activeTab,
  avatarKey,
  onChange,
  onStart
}: {
  activeTab: Tab;
  avatarKey?: string | undefined;
  onChange: (tab: Tab) => void;
  /** Absent on Run, which has its own start button. */
  onStart?: (() => void) | undefined;
}) {
  const { bar, button } = useGlass();
  const { height, bottom, right } = tabBarPosition(useSafeAreaInsets());
  const character = pickedCrew(avatarKey);
  return (
    <>
      <TabBarFrame beside={Boolean(onStart)}>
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
      {onStart && (
        <TutorialTarget id="tab-start" style={[styles.startSlot, { bottom, height, right }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start a run"
            onPress={onStart}
            style={({ pressed }) => [
              styles.start,
              { backgroundColor: button.fill },
              pressed && styles.pressed
            ]}
          >
            <NavigationIcon name="run" color={button.ink} size={26} solid />
          </Pressable>
        </TutorialTarget>
      )}
    </>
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
  startSlot: { position: 'absolute', width: DOCK_HEIGHT },
  start: {
    alignItems: 'center',
    borderRadius: DOCK_HEIGHT / 2,
    flex: 1,
    justifyContent: 'center'
  },
  pressed: { opacity: 0.74, transform: [{ scale: 0.94 }] }
});
