import { useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { Confetti } from '../components/Confetti';
import { CrewMascot } from '../components/CrewMascot';
import { GoButton } from '../components/GoButton';
import { Icon } from '../components/Icon';
import { LoopDemo } from '../components/LoopDemo';
import { Pressable } from '../components/Pressable';
import { rhoSizeFor } from '../components/SeatedRho';
import { Text } from '../components/Text';
import { crewCharacterMeta, crewCharacters, type CrewCharacter } from '../crew';
import { haptic } from '../haptics';
import { useAppTheme } from '../theme/theme';
import { SignUpCard } from './SignUpCard';
import { WELCOME_COPY, type WelcomeState } from './welcome-model';

/**
 * The first two screens, before anything is asked: pick a runner, then close a
 * practice loop and see it claimed. Someone with an account signs in from the
 * first one, and the practice can be skipped.
 */
export function WelcomeScreen({
  state,
  onChange,
  onGetStarted,
  onSignIn,
  onDragging
}: {
  state: WelcomeState;
  onChange: (next: WelcomeState) => void;
  onGetStarted: () => void;
  onSignIn: () => void;
  /** The practice loop is under a finger, so the page must not scroll. */
  onDragging?: (dragging: boolean) => void;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const { height } = useWindowDimensions();
  const [picked, setPicked] = useState<CrewCharacter>(state.crew ?? 'rho');

  if (state.step === 'loop') {
    const { claimed } = state;
    const copy = claimed ? WELCOME_COPY.claimed : WELCOME_COPY.loop;
    return (
      <SignUpCard
        key="loop"
        step="loop"
        title={copy.title}
        pose={claimed ? 'wave' : 'point'}
        line={copy.bubble}
        behindRho={claimed && <Confetti size={170} />}
        onBack={() => onChange({ ...state, step: 'runner' })}
        {...(claimed ? {} : { onSkip: onGetStarted })}
        action={<GoButton label="Continue" disabled={!claimed} onPress={onGetStarted} />}
      >
        <View style={styles.map}>
          <LoopDemo
            closed={claimed}
            onClose={() => {
              haptic('confirm');
              onChange({ ...state, claimed: true });
            }}
            onDragging={onDragging}
          />
        </View>
        <Text style={styles.caption}>{copy.caption}</Text>
      </SignUpCard>
    );
  }

  return (
    <SignUpCard
      key="runner"
      step="runner"
      title={WELCOME_COPY.runner.title}
      pose="run"
      line={WELCOME_COPY.runner.bubble}
      action={
        <GoButton
          label="Continue"
          onPress={() => onChange({ ...state, step: 'loop', crew: picked })}
        />
      }
      note={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="I already have an account"
          onPress={onSignIn}
          style={({ pressed }) => [styles.signIn, pressed && styles.pressed]}
        >
          <Text style={styles.signInText}>I already have an account</Text>
        </Pressable>
      }
    >
      <View accessibilityRole="radiogroup" style={styles.crew}>
        {crewCharacters.map((character) => {
          const selected = character === picked;
          const { name } = crewCharacterMeta[character];
          return (
            <Pressable
              key={character}
              accessibilityRole="radio"
              accessibilityLabel={name}
              accessibilityState={{ checked: selected }}
              onPress={() => {
                if (!selected) haptic('select');
                setPicked(character);
              }}
              style={[styles.runner, selected && styles.chosen]}
            >
              <CrewMascot
                character={character}
                size={Math.round(rhoSizeFor(height) * 0.5)}
                accessibility={{ mode: 'decorative' }}
              />
              <Text maxFontSizeMultiplier={1.5} style={styles.runnerName}>
                {name}
              </Text>
              {selected && (
                <View style={styles.tick}>
                  <Icon name="check" color={tokens.text.onSelected} size={16} />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </SignUpCard>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    crew: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.sm,
      marginTop: space.lg
    },
    runner: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 2,
      flexBasis: '30%',
      flexGrow: 1,
      gap: space.xs,
      justifyContent: 'center',
      paddingVertical: space.md
    },
    chosen: { backgroundColor: t.zone.ownedFill, borderColor: t.text.accent },
    runnerName: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    tick: {
      alignItems: 'center',
      backgroundColor: t.brand.lime,
      borderRadius: radius.pill,
      height: 24,
      justifyContent: 'center',
      position: 'absolute',
      right: space.xs,
      top: space.xs,
      width: 24
    },
    map: { marginTop: space.lg },
    caption: {
      color: t.text.secondary,
      fontSize: 15,
      lineHeight: 22,
      marginTop: space.md,
      textAlign: 'center'
    },
    signIn: { alignItems: 'center', justifyContent: 'center', minHeight: 48 },
    signInText: { color: t.text.primary, fontSize: 15, fontWeight: '700' },
    pressed: { opacity: 0.7 }
  });
