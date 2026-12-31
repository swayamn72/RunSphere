import { useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { AnimatedIconSwap } from '../components/AnimatedIconSwap';
import { AppleSignInButton } from '../components/AppleSignInButton';
import { Brand } from '../components/FormHeading';
import { GlassCard } from '../components/GlassCard';
import { GlowEdge } from '../components/GlowEdge';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { Icon } from '../components/Icon';
import { Chevron } from '../components/Chevron';
import { Pressable } from '../components/Pressable';
import { PrimaryButton } from '../components/primitives';
import { ProviderLogoButton } from '../components/ProviderLogoButton';
import { SeatedRho, legsOver } from '../components/SeatedRho';
import { Text, TextInput, type TextInputHandle } from '../components/Text';
import { slopFor } from '../components/touch';
import { useKeyboardOpen } from '../components/useKeyboardOpen';
import { useAppTheme } from '../theme/theme';

const CARD_CORNER = 32;

/** Rho gives way on short phones, so every way to sign in fits without scrolling. */
export const rhoSizeFor = (windowHeight: number): number =>
  Math.round(Math.min(196, Math.max(104, windowHeight * 0.42 - 162)));

/**
 * Sign in: Rho on a glass card with the password form, and Apple and Google
 * under it. While typing Rho leaves, so both fields and the button stay above
 * the keyboard. All state that outlives this step belongs to `Onboarding`.
 */
export function SignInStep({
  identifier,
  password,
  busy,
  problems,
  notice,
  error,
  onIdentifier,
  onPassword,
  onSubmit,
  onApple,
  onGoogle,
  onForgot,
  onCreateAccount,
  onBack
}: {
  /** An email address or a username. */
  identifier: string;
  password: string;
  busy: boolean;
  /** What is wrong with each field, drawn under it. */
  problems: { identifier: ReactNode; password: ReactNode };
  notice: string | undefined;
  /** A problem that belongs to no field, such as wrong details or no connection. */
  error: string | undefined;
  onIdentifier: (value: string) => void;
  onPassword: (value: string) => void;
  onSubmit: () => void;
  /** Left out where that way of signing in isn't available. */
  onApple: (() => void) | undefined;
  onGoogle: (() => void) | undefined;
  onForgot: () => void;
  onCreateAccount: () => void;
  onBack: () => void;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const { height } = useWindowDimensions();
  const typing = useKeyboardOpen();
  const [showPassword, setShowPassword] = useState(false);
  const passwordField = useRef<TextInputHandle>(null);
  const rho = rhoSizeFor(height);

  return (
    <View>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={onBack}
          hitSlop={slopFor(44)}
          style={styles.back}
        >
          <Chevron direction="back" color={tokens.text.primary} />
        </Pressable>
        <View style={styles.brand}>
          <Brand />
        </View>
        <View style={styles.backSpace} />
      </View>

      <SeatedRho size={rho} line={'Good to\nsee you!'} away={typing} />

      <GlassCard
        style={[styles.card, { paddingTop: typing ? space.xl : legsOver(rho) + space.md }]}
      >
        <GlowEdge corner={CARD_CORNER} />
        <Text accessibilityRole="header" style={styles.title}>
          Sign in
        </Text>
        <View style={styles.field}>
          <View style={styles.fieldIcon}>
            <Icon name="user" color={tokens.text.secondary} size={20} />
          </View>
          <TextInput
            accessibilityLabel="Email or username"
            autoCapitalize="none"
            autoComplete="username"
            autoCorrect={false}
            editable={!busy}
            keyboardType="email-address"
            onChangeText={onIdentifier}
            onSubmitEditing={() => passwordField.current?.focus()}
            placeholder="Email or username"
            placeholderTextColor={tokens.text.secondary}
            returnKeyType="next"
            style={styles.input}
            submitBehavior="submit"
            value={identifier}
          />
        </View>
        {problems.identifier}
        <View style={styles.field}>
          <View style={styles.fieldIcon}>
            <Icon name="lock" color={tokens.text.secondary} size={20} />
          </View>
          <TextInput
            ref={passwordField}
            accessibilityLabel="Password"
            autoCapitalize="none"
            autoComplete="current-password"
            autoCorrect={false}
            editable={!busy}
            onChangeText={onPassword}
            onSubmitEditing={onSubmit}
            placeholder="Password"
            placeholderTextColor={tokens.text.secondary}
            returnKeyType="go"
            secureTextEntry={!showPassword}
            style={styles.input}
            value={password}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            onPress={() => setShowPassword((visible) => !visible)}
            style={styles.reveal}
          >
            <AnimatedIconSwap
              name={showPassword ? 'eye-off' : 'eye'}
              color={tokens.text.secondary}
            />
          </Pressable>
        </View>
        {problems.password}
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={styles.notice}>
            {notice}
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Forgot password?"
          disabled={busy}
          onPress={onForgot}
          style={styles.forgot}
        >
          <Text style={styles.link}>Forgot password?</Text>
        </Pressable>
        <PrimaryButton
          arrow={false}
          label={busy ? 'Signing in…' : 'Sign in'}
          accessibilityLabel="Sign in"
          disabled={busy}
          onPress={onSubmit}
        />
      </GlassCard>

      {onApple && onGoogle ? (
        <>
          <Text style={styles.or}>or continue with</Text>
          <View style={styles.logos}>
            <ProviderLogoButton provider="apple" disabled={busy} onPress={onApple} />
            <ProviderLogoButton provider="google" disabled={busy} onPress={onGoogle} />
          </View>
        </>
      ) : onApple || onGoogle ? (
        <>
          <Text style={styles.or}>or</Text>
          {onApple && <AppleSignInButton disabled={busy} onPress={onApple} />}
          {onGoogle && <GoogleSignInButton disabled={busy} onPress={onGoogle} />}
        </>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="New here? Create account"
        disabled={busy}
        onPress={onCreateAccount}
        style={styles.footer}
      >
        <Text style={styles.footerText}>
          New here? <Text style={styles.link}>Create account</Text>
        </Text>
      </Pressable>
    </View>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: space.lg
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
    // Keeps the logo in the middle, with nothing on the right to balance Back.
    backSpace: { width: 44 },
    brand: { alignItems: 'center', flexDirection: 'row', gap: space.sm },
    card: { borderRadius: CARD_CORNER, padding: space.xl },
    title: { color: t.text.primary, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
    field: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderColor: t.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.md,
      marginTop: space.md,
      minHeight: 56,
      paddingLeft: space.lg
    },
    fieldIcon: { flexShrink: 0, width: 20 },
    input: {
      alignSelf: 'stretch',
      color: t.text.primary,
      flex: 1,
      fontSize: 15,
      minHeight: 54,
      minWidth: 0,
      paddingRight: space.md
    },
    reveal: { alignItems: 'center', height: 54, justifyContent: 'center', width: 54 },
    notice: { color: t.text.secondary, fontSize: 14, lineHeight: 20, marginTop: space.md },
    error: {
      color: t.text.danger,
      fontSize: 14,
      fontWeight: '600',
      lineHeight: 20,
      marginTop: space.md
    },
    forgot: { alignSelf: 'flex-end', justifyContent: 'center', minHeight: 44 },
    link: { color: t.text.accent, fontSize: 15, fontWeight: '700' },
    or: {
      color: t.text.secondary,
      fontSize: 14,
      marginBottom: space.md,
      marginTop: space.xl,
      textAlign: 'center'
    },
    logos: { flexDirection: 'row', gap: space.xl, justifyContent: 'center' },
    footer: {
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: space.md,
      minHeight: 48
    },
    footerText: { color: t.text.secondary, fontSize: 15 }
  });
