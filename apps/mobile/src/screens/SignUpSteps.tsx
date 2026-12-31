import { useMemo, useRef } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import { AppleSignInButton } from '../components/AppleSignInButton';
import { FormError, FormField, PasswordField } from '../components/FormField';
import { GoButton } from '../components/GoButton';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { Icon } from '../components/Icon';
import { Pressable } from '../components/Pressable';
import { Text, type TextInputHandle } from '../components/Text';
import { TEXT_TAP_SLOP, slopFor } from '../components/touch';
import type { AccountFieldName } from '../onboarding';
import { useAppTheme } from '../theme/theme';
import { SIGN_UP_AGREEMENT, agreementParts, type LegalLink } from './legal-model';
import { SignUpCard } from './SignUpCard';
import {
  birthDateFilled,
  birthDateText,
  readBirthDate,
  type BirthDate,
  type SignUpStep
} from './sign-up-model';

interface Draft extends BirthDate {
  readonly email: string;
  readonly password: string;
  readonly name: string;
  readonly username: string;
  readonly acceptedLegal: boolean;
}

/**
 * The sign-up screens between the welcome and the account being made: how to
 * join, name, and birthday. Each asks for one or two things and checks them
 * before moving on. What was typed, and what happens next, is `Onboarding`'s.
 */
export function SignUpSteps({
  step,
  draft,
  busy,
  problems,
  error,
  emailTaken,
  nameOptional,
  usernameOpen,
  legal,
  onChange,
  onEditUsername,
  onAcceptLegal,
  onOpenLegal,
  onApple,
  onGoogle,
  onEmail,
  onContinue,
  onSignIn,
  onBack
}: {
  step: SignUpStep;
  draft: Draft;
  busy: boolean;
  /** What is wrong with each field, once the runner has tried to move on. */
  problems: Partial<Record<AccountFieldName, string>>;
  /** A problem that belongs to no field, such as no connection. */
  error: string | undefined;
  /** The address already has an account, so signing in is the way on. */
  emailTaken: boolean;
  /** Apple shares a name at most once, so an Apple sign-up can go without (ADR-0035). */
  nameOptional: boolean;
  /** The username is a field to edit, rather than the one suggested. */
  usernameOpen: boolean;
  legal: readonly LegalLink[];
  onChange: (field: AccountFieldName, update: Partial<Omit<Draft, 'acceptedLegal'>>) => void;
  onEditUsername: () => void;
  onAcceptLegal: (accepted: boolean) => void;
  onOpenLegal: (url: string) => void;
  /** Left out where that way of signing up isn't available. */
  onApple: (() => void) | undefined;
  onGoogle: (() => void) | undefined;
  onEmail: () => void;
  onContinue: () => void;
  onSignIn: () => void;
  onBack: () => void;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const passwordField = useRef<TextInputHandle>(null);
  const hasChoice = Boolean(onApple ?? onGoogle);
  const signInLink = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Already have an account? Sign in"
      disabled={busy}
      hitSlop={TEXT_TAP_SLOP}
      onPress={onSignIn}
    >
      <Text style={styles.noteText}>
        Already have an account? <Text style={styles.link}>Sign in</Text>
      </Text>
    </Pressable>
  );
  const next = <GoButton label="Continue" disabled={busy} onPress={onContinue} />;

  if (step === 'join')
    return (
      <SignUpCard
        step="join"
        title="Save your runner"
        pose="peek"
        onBack={onBack}
        note={signInLink}
      >
        <View style={styles.ways}>
          {onApple && <AppleSignInButton disabled={busy} onPress={onApple} />}
          {onGoogle && <GoogleSignInButton white disabled={busy} onPress={onGoogle} />}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Use email"
            disabled={busy}
            onPress={onEmail}
            style={({ pressed }) => [styles.email, (pressed || busy) && styles.dimmed]}
          >
            <Icon name="mail" color={tokens.text.primary} size={20} />
            <Text style={styles.emailText}>Use email</Text>
          </Pressable>
        </View>
        <FormError>{error}</FormError>
      </SignUpCard>
    );

  if (step === 'email')
    return (
      <SignUpCard
        step="email"
        title="Your email"
        pose="wave"
        onBack={onBack}
        action={next}
        note={hasChoice ? undefined : signInLink}
      >
        <FormField
          icon="mail"
          label="Email address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          editable={!busy}
          keyboardType="email-address"
          onChangeText={(email) => onChange('email', { email })}
          onSubmitEditing={() => passwordField.current?.focus()}
          returnKeyType="next"
          submitBehavior="submit"
          value={draft.email}
        />
        <FormError>{problems.email}</FormError>
        {emailTaken && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sign in with this email"
            onPress={onSignIn}
            style={styles.inlineLink}
          >
            <Text style={styles.link}>Sign in with this email</Text>
          </Pressable>
        )}
        <PasswordField
          ref={passwordField}
          autoComplete="new-password"
          editable={!busy}
          onChangeText={(password) => onChange('password', { password })}
          onSubmitEditing={onContinue}
          returnKeyType="next"
          value={draft.password}
        />
        {problems.password ? (
          <FormError>{problems.password}</FormError>
        ) : (
          <Text style={styles.help}>8 characters or more.</Text>
        )}
        <FormError>{error}</FormError>
      </SignUpCard>
    );

  if (step === 'name')
    return (
      <SignUpCard
        step="name"
        title={'What should we\ncall you?'}
        pose="wave"
        onBack={onBack}
        action={next}
      >
        <FormField
          icon="user"
          label="Your name"
          placeholder={nameOptional ? 'Your name (optional)' : 'Your name'}
          autoCapitalize="words"
          autoComplete="name"
          autoCorrect={false}
          editable={!busy}
          onChangeText={(name) => onChange('name', { name })}
          onSubmitEditing={onContinue}
          returnKeyType="next"
          value={draft.name}
        />
        <FormError>{problems.name}</FormError>
        {usernameOpen ? (
          <>
            <FormField
              icon="at-sign"
              label="Username"
              autoCapitalize="none"
              autoComplete="username-new"
              autoCorrect={false}
              editable={!busy}
              onChangeText={(username) => onChange('username', { username })}
              onSubmitEditing={onContinue}
              returnKeyType="next"
              value={draft.username}
            />
            <FormError>{problems.username}</FormError>
          </>
        ) : draft.username ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Your username is ${draft.username}. Change it`}
            disabled={busy}
            onPress={onEditUsername}
            style={styles.username}
          >
            <Icon name="pencil" color={tokens.text.secondary} size={20} />
            <Text style={styles.usernameText}>@{draft.username}</Text>
          </Pressable>
        ) : null}
        <FormError>{error}</FormError>
      </SignUpCard>
    );

  return (
    <SignUpCard
      step="birthday"
      title="When’s your birthday?"
      pose="balloon"
      onBack={onBack}
      action={
        <GoButton
          label={busy ? 'Creating account…' : 'Create account'}
          accessibilityLabel="Create account"
          disabled={busy}
          onPress={onContinue}
        />
      }
    >
      <FormField
        icon="calendar"
        label="Date of birth, day first"
        placeholder="DD/MM/YYYY"
        editable={!busy}
        keyboardType="number-pad"
        onChangeText={(typed) => {
          const date = readBirthDate(typed);
          // The number pad has no Done key, and the box to tick is under it.
          if (birthDateFilled(date) && !birthDateFilled(draft)) Keyboard.dismiss();
          onChange('birthDate', date);
        }}
        value={birthDateText(draft)}
      />
      {problems.birthDate ? (
        <FormError>{problems.birthDate}</FormError>
      ) : (
        <Text style={styles.help}>Only used to check you’re 18 or older.</Text>
      )}
      <View style={styles.agreement}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: draft.acceptedLegal }}
          accessibilityLabel={SIGN_UP_AGREEMENT}
          disabled={busy}
          hitSlop={slopFor(28)}
          onPress={() => onAcceptLegal(!draft.acceptedLegal)}
          style={[styles.box, draft.acceptedLegal && styles.boxTicked]}
        >
          {draft.acceptedLegal && <Icon name="check" color={tokens.text.onSelected} size={20} />}
        </Pressable>
        {/* The links are inside the sentence, so each opens on its own and the
            rest of it ticks the box. */}
        <Text
          onPress={() => {
            if (!busy) onAcceptLegal(!draft.acceptedLegal);
          }}
          style={styles.agreementText}
        >
          {agreementParts(legal).map(({ text, link }) =>
            link ? (
              <Text
                key={text}
                accessibilityRole="link"
                accessibilityLabel={link.label}
                onPress={() => onOpenLegal(link.url)}
                style={styles.agreementLink}
              >
                {text}
              </Text>
            ) : (
              text
            )
          )}
        </Text>
      </View>
      <FormError>{problems.terms}</FormError>
      <FormError>{error}</FormError>
    </SignUpCard>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    ways: { gap: space.lg, marginTop: space.xl },
    email: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceRaised,
      borderColor: t.border.strong,
      borderRadius: radius.pill,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.md,
      justifyContent: 'center',
      minHeight: 50
    },
    emailText: { color: t.text.primary, fontSize: 15, fontWeight: '600' },
    dimmed: { opacity: 0.72 },
    noteText: { color: t.text.secondary, fontSize: 15 },
    link: { color: t.text.accent, fontSize: 15, fontWeight: '700' },
    inlineLink: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44 },
    username: {
      alignItems: 'center',
      alignSelf: 'flex-start',
      flexDirection: 'row',
      gap: space.sm,
      minHeight: 48,
      paddingHorizontal: space.sm
    },
    usernameText: { color: t.text.secondary, flexShrink: 1, fontSize: 15, fontWeight: '600' },
    help: { color: t.text.secondary, fontSize: 14, lineHeight: 20, marginTop: space.sm },
    agreement: { flexDirection: 'row', gap: space.md, marginTop: space.xl },
    box: {
      alignItems: 'center',
      borderColor: t.border.strong,
      borderRadius: radius.chip,
      borderWidth: 2,
      height: 28,
      justifyContent: 'center',
      width: 28
    },
    boxTicked: { backgroundColor: t.brand.lime, borderColor: t.brand.lime },
    agreementText: { color: t.text.primary, flex: 1, fontSize: 15, lineHeight: 22 },
    agreementLink: { color: t.text.primary, fontWeight: '600', textDecorationLine: 'underline' }
  });
