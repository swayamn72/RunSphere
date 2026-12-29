import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../components/Pressable';
import type { Profile } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { avatarKeyFor, crewCharacterMeta, crewCharacters, pickedCrew } from '../crew';
import { CrewAvatar } from '../components/CrewMascot';
import { Icon } from '../components/Icon';
import { MovingMascot } from '../components/MovingMascot';
import { BackHeader, PrimaryButton } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import { useConfirm } from '../components/useConfirm';
import { haptic } from '../haptics';
import { failureMessage } from '../failure-copy';
import { crewTints } from '../theme/crew-tints';
import { useAppTheme } from '../theme/theme';

/**
 * Choose a mascot, or your initials, as the picture other runners see. It is
 * saved in the profile's cosmetic key, so nothing is uploaded.
 */
export function PickRunnerScreen({
  api,
  avatarKey,
  initials,
  onBack,
  onSaved
}: {
  api: MobileApiClient;
  avatarKey: string | undefined;
  initials: string;
  onBack: () => void;
  onSaved: (profile: Profile) => void;
}) {
  const styles = useAppStyles();
  const { tokens, colorScheme } = useAppTheme();
  const saved = pickedCrew(avatarKey);
  const [picked, setPicked] = useState(saved);
  const [beat, setBeat] = useState(0);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirmed, confirm } = useConfirm();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const choose = (next: typeof picked) => {
    if (next !== picked) haptic('select');
    setPicked(next);
    setNotice('');
    setBeat((count) => count + 1);
  };

  const save = async () => {
    setBusy(true);
    setNotice('');
    try {
      const profile = await api.updateProfile({ cosmetic: { avatarKey: avatarKeyFor(picked) } });
      onSaved(profile);
      if (mounted.current) confirm();
    } catch (error) {
      if (mounted.current)
        setNotice(failureMessage(error, 'Couldn’t save your picture. Try again.'));
    }
    if (mounted.current) setBusy(false);
  };

  return (
    <>
      <BackHeader label="Pick your runner" onBack={onBack} prominent />
      <View style={styles.pickRunnerHero}>
        <View
          style={[
            styles.pickRunnerPortrait,
            picked && { backgroundColor: crewTints[colorScheme][picked] }
          ]}
        >
          {picked ? (
            <MovingMascot
              character={picked}
              size={148}
              mood={beat ? 'cheer' : 'wave'}
              beat={beat}
            />
          ) : (
            <Text style={styles.pickRunnerInitials}>{initials}</Text>
          )}
        </View>
        <Text style={styles.pickRunnerName}>
          {picked ? crewCharacterMeta[picked].name : 'Your initials'}
        </Text>
        <Text style={styles.pickRunnerRole}>
          {picked ? crewCharacterMeta[picked].role : 'Keep it simple.'}
        </Text>
      </View>
      <View accessibilityRole="radiogroup" style={styles.pickRunnerGrid}>
        {crewCharacters.map((character) => {
          const selected = character === picked;
          return (
            <Pressable
              key={character}
              accessibilityRole="radio"
              accessibilityLabel={crewCharacterMeta[character].name}
              accessibilityState={{ checked: selected, disabled: busy }}
              disabled={busy}
              onPress={() => choose(character)}
              style={({ pressed }) => [
                styles.pickRunnerTile,
                selected && styles.pickRunnerTileSelected,
                pressed && styles.buttonPressed
              ]}
            >
              <CrewAvatar character={character} size={72} />
              <Text style={styles.pickRunnerTileName}>{crewCharacterMeta[character].name}</Text>
              {selected && (
                <View style={styles.pickRunnerCheck}>
                  <Icon name="check" color={tokens.text.onAccent} size={14} />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: !picked, disabled: busy }}
        disabled={busy}
        onPress={() => choose(undefined)}
        style={styles.pickRunnerInitialsButton}
      >
        <Text style={styles.textButton}>Use my initials</Text>
      </Pressable>
      {notice !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.pickRunnerNotice}>
          {notice}
        </Text>
      )}
      <PrimaryButton
        accessibilityLabel="Save your picture"
        label={busy ? 'Saving…' : 'Save'}
        disabled={busy || (picked === saved && !confirmed)}
        onPress={() => void save()}
        confirmed={confirmed}
      />
    </>
  );
}
