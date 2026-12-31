import { useMemo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { Chevron } from '../components/Chevron';
import { GlassCard } from '../components/GlassCard';
import { GlowEdge } from '../components/GlowEdge';
import { Pressable } from '../components/Pressable';
import { SeatedRho, legsOver, rhoSizeFor } from '../components/SeatedRho';
import { Text } from '../components/Text';
import { TEXT_TAP_SLOP, slopFor } from '../components/touch';
import { useBackButton } from '../components/useBackButton';
import { useKeyboardOpen } from '../components/useKeyboardOpen';
import type { RhoPoseName } from '../crew-assets';
import { useAppTheme } from '../theme/theme';
import { SIGN_UP_AT, SIGN_UP_STEPS } from './sign-up-model';

const CARD_CORNER = 32;

/**
 * The frame of every sign-up step (ADR-0036): how far along it is, Rho on a
 * glass card with one question in it, and one button under it. The card fills
 * the screen, so the button is in the same place each time. Rho leaves while
 * typing, as on the sign-in screen.
 */
export function SignUpCard({
  step,
  title,
  pose,
  line,
  behindRho,
  onBack,
  onSkip,
  action,
  note,
  children
}: {
  step: keyof typeof SIGN_UP_AT;
  title: string;
  pose: RhoPoseName;
  /** What Rho says, if anything. */
  line?: string;
  behindRho?: ReactNode;
  /** Left out where there is nothing to go back to. */
  onBack?: (() => void) | undefined;
  onSkip?: () => void;
  /** The one button. */
  action?: ReactNode;
  /** A line or a link under it. */
  note?: ReactNode;
  children: ReactNode;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const { height } = useWindowDimensions();
  const typing = useKeyboardOpen();
  useBackButton(onBack);
  const rho = rhoSizeFor(height);
  const at = SIGN_UP_AT[step];

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        {onBack && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={onBack}
            hitSlop={slopFor(44)}
            style={styles.back}
          >
            <Chevron direction="back" color={tokens.text.primary} />
          </Pressable>
        )}
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`Step ${at} of ${SIGN_UP_STEPS}`}
          style={styles.progress}
        >
          {Array.from({ length: SIGN_UP_STEPS }, (_, index) => (
            <View key={index} style={[styles.bar, index < at && styles.barDone]} />
          ))}
        </View>
        {onSkip && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip to sign up"
            hitSlop={TEXT_TAP_SLOP}
            onPress={onSkip}
            style={styles.skip}
          >
            <Text maxFontSizeMultiplier={1.5} style={styles.skipText}>
              Skip
            </Text>
          </Pressable>
        )}
      </View>

      <SeatedRho size={rho} pose={pose} line={line} away={typing}>
        {behindRho}
      </SeatedRho>

      <GlassCard
        style={[styles.card, { paddingTop: typing ? space.xl : legsOver(rho, pose) + space.md }]}
      >
        <GlowEdge corner={CARD_CORNER} />
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
          {title}
        </Text>
        {children}
      </GlassCard>

      <View style={styles.actions}>
        {action}
        <View style={styles.note}>{note}</View>
      </View>
    </View>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    root: { flexGrow: 1 },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.lg,
      marginBottom: space.lg,
      minHeight: 44
    },
    back: {
      alignItems: 'center',
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.pill,
      borderWidth: 1,
      height: 44,
      justifyContent: 'center',
      width: 44
    },
    progress: { flex: 1, flexDirection: 'row', gap: space.sm },
    bar: { backgroundColor: t.border.subtle, borderRadius: radius.pill, flex: 1, height: 6 },
    barDone: { backgroundColor: t.brand.lime },
    skip: { alignItems: 'flex-end', justifyContent: 'center', minHeight: 44 },
    skipText: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    card: { borderRadius: CARD_CORNER, flexGrow: 1, padding: space.xl },
    title: { color: t.text.primary, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
    actions: { marginTop: space.xl },
    // Kept even when empty, so the button above stays put between steps.
    note: { alignItems: 'center', justifyContent: 'center', minHeight: 48 }
  });
