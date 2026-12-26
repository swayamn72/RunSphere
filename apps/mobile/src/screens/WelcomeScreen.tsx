import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { Confetti } from '../components/Confetti';
import { CrewMascot } from '../components/CrewMascot';
import { Icon } from '../components/Icon';
import { LoopDemo } from '../components/LoopDemo';
import { MovingMascot, type MascotMood } from '../components/MovingMascot';
import { NavigationIcon } from '../components/NavigationIcon';
import { Text } from '../components/Text';
import { TEXT_TAP_SLOP } from '../components/touch';
import { useTypedLine } from '../components/typed-line';
import { crewCharacterMeta, crewCharacters, type CrewCharacter } from '../crew';
import { haptic } from '../haptics';
import { useAppTheme } from '../theme/theme';
import type { LegalLink } from './legal-model';
import {
  RUN_GOALS,
  WELCOME_COPY,
  WELCOME_STEPS,
  claimedLine,
  nextStep,
  previousStep,
  type WelcomeState
} from './welcome-model';

/**
 * The first screens: four short steps that end at sign-up. Someone with an
 * account signs in from the first one, and Skip goes straight to sign-up.
 */
export function WelcomeScreen({
  state,
  onChange,
  onGetStarted,
  onSignIn,
  legal,
  onOpenLegal
}: {
  state: WelcomeState;
  onChange: (next: WelcomeState) => void;
  onGetStarted: () => void;
  onSignIn: () => void;
  legal: readonly LegalLink[];
  onOpenLegal: (url: string) => void;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const { step, goal } = state;
  const [picked, setPicked] = useState<CrewCharacter>(state.crew ?? 'rho');
  const [beat, setBeat] = useState(0);
  const index = WELCOME_STEPS.indexOf(step);
  const first = index === 0;

  useEffect(() => {
    if (first) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onChange({ ...state, step: previousStep(step) });
      return true;
    });
    return () => listener.remove();
  }, [first, onChange, state, step]);

  const advance = () => {
    if (step === 'claimed') return onGetStarted();
    onChange({ ...state, step: nextStep(step), ...(step === 'runner' ? { crew: picked } : {}) });
  };
  const closeLoop = () => {
    haptic('confirm');
    onChange({ ...state, step: 'claimed' });
  };
  const waiting = step === 'loop';
  const guide = state.crew ?? 'rho';

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        {!first && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => onChange({ ...state, step: previousStep(step) })}
            style={styles.back}
          >
            <View style={styles.backIcon}>
              <NavigationIcon name="chevron" color={tokens.text.primary} />
            </View>
          </Pressable>
        )}
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`Step ${index + 1} of ${WELCOME_STEPS.length}`}
          style={styles.progress}
        >
          {WELCOME_STEPS.map((name, at) => (
            <View key={name} style={[styles.bar, at <= index && styles.barDone]} />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip to sign up"
          hitSlop={TEXT_TAP_SLOP}
          onPress={onGetStarted}
          style={styles.skip}
        >
          <Text maxFontSizeMultiplier={1.5} style={styles.skipText}>
            Skip
          </Text>
        </Pressable>
      </View>

      {step === 'hello' && (
        <Speaker character="rho" mood="wave" line={WELCOME_COPY.hello.bubble} styles={styles} />
      )}
      {step === 'runner' && (
        <View style={styles.stage}>
          <MovingMascot character={picked} size={132} mood={beat ? 'cheer' : 'wave'} beat={beat} />
        </View>
      )}
      {step === 'loop' && (
        <Speaker character={guide} mood="lean" line={WELCOME_COPY.loop.bubble} styles={styles} />
      )}
      {step === 'claimed' && (
        <View style={styles.stage}>
          <Confetti size={170} />
          <MovingMascot character={guide} size={132} mood="cheer" />
        </View>
      )}

      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
        {WELCOME_COPY[step].title}
      </Text>

      {step === 'hello' && (
        <View accessibilityRole="radiogroup" style={styles.goals}>
          {RUN_GOALS.map((option) => {
            const selected = option.id === goal;
            return (
              <Pressable
                key={option.id}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ checked: selected }}
                onPress={() => onChange({ ...state, goal: option.id })}
                style={[styles.choice, styles.goal, selected && styles.chosen]}
              >
                <View style={styles.goalIcon}>
                  <Icon name={option.icon} color={tokens.text.accent} size={24} />
                </View>
                <Text style={styles.goalLabel}>{option.label}</Text>
                <View style={[styles.radio, selected && styles.radioOn]}>
                  {selected && <Icon name="check" color={tokens.text.onSelected} size={16} />}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {step === 'runner' && (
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
                  setPicked(character);
                  setBeat((count) => count + 1);
                }}
                style={[styles.choice, styles.runner, selected && styles.chosen]}
              >
                <CrewMascot
                  character={character}
                  size={84}
                  accessibility={{ mode: 'decorative' }}
                />
                <Text maxFontSizeMultiplier={1.5} style={styles.runnerName}>
                  {name}
                </Text>
                {selected && (
                  <View style={[styles.radio, styles.radioOn, styles.corner]}>
                    <Icon name="check" color={tokens.text.onSelected} size={16} />
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      )}

      {(step === 'loop' || step === 'claimed') && (
        <>
          <LoopDemo closed={step === 'claimed'} onClose={closeLoop} />
          <Text style={styles.caption}>
            {waiting ? 'Drag the dot to the start' : claimedLine(goal)}
          </Text>
        </>
      )}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: waiting }}
          disabled={waiting}
          onPress={advance}
          style={({ pressed }) => [
            styles.next,
            waiting && styles.nextWaiting,
            pressed && styles.pressed
          ]}
        >
          <Text style={[styles.nextText, waiting && styles.nextTextWaiting]}>
            {step === 'claimed' ? 'Create my account' : 'Continue'}
          </Text>
        </Pressable>
        {first && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="I already have an account"
            onPress={onSignIn}
            style={({ pressed }) => [styles.signIn, pressed && styles.pressed]}
          >
            <Text style={styles.signInText}>I already have an account</Text>
          </Pressable>
        )}
        {first && legal.length > 0 && (
          <View style={styles.legal}>
            {legal.map((link) => (
              <Pressable
                key={link.page}
                accessibilityRole="link"
                accessibilityLabel={link.label}
                hitSlop={8}
                onPress={() => onOpenLegal(link.url)}
              >
                <Text style={styles.legalText}>{link.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

function Speaker({
  character,
  mood,
  line,
  styles
}: {
  character: CrewCharacter;
  mood: MascotMood;
  line: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const { reduceMotion } = useAppTheme();
  const typed = useTypedLine(line, reduceMotion);
  return (
    <View style={styles.stage}>
      <MovingMascot character={character} size={150} mood={mood} />
      <View accessible accessibilityLabel={line} style={styles.bubble}>
        {/* The whole line holds the bubble's size while it types on. */}
        <Text style={[styles.bubbleText, styles.bubbleGhost]}>{line}</Text>
        <Text style={[styles.bubbleText, styles.bubbleTyped]}>{typed}</Text>
      </View>
    </View>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    root: { flexGrow: 1 },
    top: { alignItems: 'center', flexDirection: 'row', gap: space.md, minHeight: 44 },
    back: {
      alignItems: 'center',
      height: 44,
      justifyContent: 'center',
      marginLeft: -12,
      width: 44
    },
    backIcon: { transform: [{ rotate: '180deg' }] },
    progress: { flex: 1, flexDirection: 'row', gap: space.sm },
    bar: { backgroundColor: t.border.subtle, borderRadius: radius.pill, flex: 1, height: 8 },
    barDone: { backgroundColor: t.brand.lime },
    skip: { alignItems: 'flex-end', justifyContent: 'center', minHeight: 44, minWidth: 56 },
    skipText: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    stage: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      justifyContent: 'center',
      marginTop: space.md,
      minHeight: 156
    },
    bubble: {
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      flexShrink: 1,
      padding: space.lg
    },
    bubbleText: { color: t.text.primary, fontSize: 20, fontWeight: '700', lineHeight: 26 },
    bubbleGhost: { opacity: 0 },
    bubbleTyped: { left: space.lg, position: 'absolute', right: space.lg, top: space.lg },
    title: {
      color: t.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.4,
      marginBottom: space.lg,
      marginTop: space.lg,
      textAlign: 'center'
    },
    choice: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 2
    },
    chosen: { backgroundColor: t.zone.ownedFill, borderColor: t.text.accent },
    goals: { gap: space.md },
    goal: { flexDirection: 'row', gap: space.lg, minHeight: 72, padding: space.md },
    goalIcon: {
      alignItems: 'center',
      backgroundColor: t.zone.ownedFill,
      borderRadius: radius.control,
      height: 44,
      justifyContent: 'center',
      width: 44
    },
    goalLabel: { color: t.text.primary, flex: 1, fontSize: 20, fontWeight: '600' },
    radio: {
      alignItems: 'center',
      borderColor: t.border.strong,
      borderRadius: radius.pill,
      borderWidth: 2,
      height: 28,
      justifyContent: 'center',
      width: 28
    },
    radioOn: { backgroundColor: t.brand.lime, borderColor: t.brand.lime },
    corner: { position: 'absolute', right: space.xs, top: space.xs },
    crew: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    runner: { flexBasis: '30%', flexGrow: 1, gap: space.xs, paddingVertical: space.md },
    runnerName: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    caption: {
      color: t.text.secondary,
      fontSize: 15,
      lineHeight: 22,
      marginTop: space.md,
      textAlign: 'center'
    },
    actions: { marginTop: 'auto', paddingTop: space.xl },
    next: {
      alignItems: 'center',
      backgroundColor: t.brand.lime,
      borderRadius: radius.pill,
      justifyContent: 'center',
      minHeight: 56,
      paddingHorizontal: space.xl,
      paddingVertical: space.md
    },
    nextWaiting: { backgroundColor: t.background.surfaceInset },
    nextText: { color: t.text.onSelected, fontSize: 20, fontWeight: '700' },
    nextTextWaiting: { color: t.text.secondary },
    signIn: { alignItems: 'center', justifyContent: 'center', marginTop: space.sm, minHeight: 48 },
    signInText: { color: t.text.primary, fontSize: 15, fontWeight: '700' },
    pressed: { opacity: 0.7 },
    legal: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.lg,
      justifyContent: 'center',
      marginTop: space.sm
    },
    legalText: { color: t.text.secondary, fontSize: 12, textDecorationLine: 'underline' }
  });
