import { useEffect, useRef, useState } from 'react';
import { NativeModules, Platform, Pressable, View } from 'react-native';
import { SettingsGroup } from '../components/primitives';
import { Text } from '../components/Text';
import { useAppStyles } from '../components/styles';

type AppIcon = 'dark' | 'light';

const launcherIcon =
  Platform.OS === 'android'
    ? (NativeModules?.TurfrLauncherIcon as
        { getIcon(): Promise<AppIcon>; setIcon(icon: AppIcon): Promise<AppIcon> } | undefined)
    : undefined;

const options = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' }
] as const;

export function AppIconSettings() {
  const styles = useAppStyles();
  const [icon, setIcon] = useState<AppIcon>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const switching = useRef(false);

  useEffect(() => {
    let active = true;
    void launcherIcon?.getIcon().then(
      (selected) => {
        if (active) setIcon(selected);
      },
      () => {
        if (active) setNotice('Couldn’t load your app icon. Reopen Settings to try again.');
      }
    );
    return () => {
      active = false;
    };
  }, []);

  async function selectIcon(selected: AppIcon) {
    if (!launcherIcon || switching.current || selected === icon) return;
    switching.current = true;
    setBusy(true);
    setNotice('');
    try {
      setIcon(await launcherIcon.setIcon(selected));
    } catch {
      setNotice('Couldn’t change your app icon. Try again.');
    } finally {
      switching.current = false;
      setBusy(false);
    }
  }

  if (!launcherIcon) return null;

  const disabled = busy || icon === undefined;
  return (
    <SettingsGroup title="App icon">
      <View style={styles.appearanceBody}>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="App icon"
          style={[styles.segmented, styles.appearanceTrack]}
        >
          {options.map(({ value, label }) => {
            const checked = icon === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityLabel={`${label} app icon`}
                accessibilityState={{ checked, disabled }}
                disabled={disabled}
                onPress={() => void selectIcon(value)}
                style={[
                  styles.segment,
                  styles.appearanceOption,
                  checked && styles.appearanceSelected
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    styles.appearanceLabel,
                    checked && styles.appearanceSelectedLabel
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.settingsHint} accessibilityLiveRegion="polite">
          {notice || 'Your home screen may take a moment to update.'}
        </Text>
      </View>
    </SettingsGroup>
  );
}
