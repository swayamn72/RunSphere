import { StatusBar } from 'expo-status-bar';
import { failureMessage } from '../failure-copy';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { AppState, Linking, ScrollView, View } from 'react-native';
import { Pressable } from '../components/Pressable';
// Not React Native's own, which insets nothing on Android's edge-to-edge screens.
import { GlassScreen } from '../components/GlassScreen';
import { Text, TextInput } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { AnimatedIconSwap } from '../components/AnimatedIconSwap';
import { statusBarStyleFor } from '../theme/theme-state';
import type { MobileApiClient } from '../api-client';
import { AuthFailure } from '../auth-failure';
import { getLocationPermissionState } from '../location-permission';
import {
  accountFieldProblems,
  appleDetailsProblems,
  dateOfBirthFrom,
  googleDetailsProblems,
  signInIdentifier
} from '../onboarding';
import { appleTokens } from '../apple-sign-in';
import {
  APPLE_DETAILS_LEAD,
  APPLE_TOKEN_EXPIRED,
  appleTokenProblem,
  type AppleCredential,
  type AppleTokenSource
} from '../apple-sign-in-model';
import { AppleSignInButton } from '../components/AppleSignInButton';
import { googleTokens } from '../google-sign-in';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { Chevron } from '../components/Chevron';
import { FormHeading } from '../components/FormHeading';
import {
  GOOGLE_DETAILS_LEAD,
  GOOGLE_DETAILS_TITLE,
  GOOGLE_TOKEN_EXPIRED,
  googleTokenProblem,
  type GoogleTokenSource
} from '../google-sign-in-model';
import { OnboardingLocationStep } from './OnboardingLocationStep';
import { OnboardingSocialStep, type SocialChoices } from './OnboardingSocialStep';
import { runsReach } from './visibility-preview-model';
import { WelcomeScreen } from './WelcomeScreen';
import { initialWelcomeState } from './welcome-model';
import { avatarKeyFor } from '../crew';
import { AccountRecoveryScreen } from './AccountRecoveryScreen';
import { SIGN_UP_AGREEMENT, legalLinks } from './legal-model';
import { LEGAL_POLICY_VERSION, normalizeUsername } from '@runsphere/domain';
import type { AccountMode, initialOnboardingState, onboardingReducer } from '../onboarding';
import { PrimaryButton, StepHeader } from '../components/primitives';
import { KeyboardSafe } from '../components/ScreenShell';
import { useAppStyles } from '../components/styles';
import { TEXT_TAP_SLOP } from '../components/touch';

/** A Google or Apple sign-in waiting for the sign-up details, sent again with them. */
type PendingSignUp =
  | { readonly provider: 'google'; readonly idToken: string }
  | {
      readonly provider: 'apple';
      readonly proof: Pick<AppleCredential, 'identityToken' | 'nonce'> & { readonly grant: string };
    };

type AccountField = keyof ReturnType<typeof accountFieldProblems>;
type AccountUpdate = Extract<Parameters<typeof onboardingReducer>[1], { type: 'updateAccount' }>;

interface OnboardingProps {
  state: typeof initialOnboardingState;
  api: MobileApiClient;
  /** Where Google ID tokens come from; the native SDK unless a test says otherwise. */
  google?: GoogleTokenSource;
  /** The same for Apple's sheet, on iPhone. */
  apple?: AppleTokenSource;
  dispatch: React.Dispatch<Parameters<typeof onboardingReducer>[1]>;
  onAuthenticated: (session: Awaited<ReturnType<MobileApiClient['login']>>) => void;
}

export function Onboarding(props: OnboardingProps) {
  return (
    <GlassScreen>
      <OnboardingSteps {...props} />
    </GlassScreen>
  );
}

/** Inside the glass screen, so its own styles come out in glass too. */
function OnboardingSteps({
  state,
  dispatch,
  api,
  onAuthenticated,
  google = googleTokens,
  apple = appleTokens
}: OnboardingProps) {
  const styles = useAppStyles();
  const { colorScheme, tokens } = useAppTheme();
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<{
    message: string;
    field?: AccountField;
    kind?: AuthFailure['kind'];
  }>();
  const [showPassword, setShowPassword] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  /** Forgot password replaces the sign-in form until it's done or backed out of. */
  const [recovering, setRecovering] = useState(false);
  /** The welcome steps' practice loop is being dragged. */
  const [dragging, setDragging] = useState(false);
  const [welcome, setWelcome] = useState(initialWelcomeState);
  /**
   * A Google or Apple sign-in that still needs sign-up details (ADR-0018,
   * ADR-0035): the server answered `needs-details`, and this proof is sent
   * again with them. Kept only in memory and only for this step.
   */
  const [pending, setPending] = useState<PendingSignUp>();
  /**
   * Step 2's choices, kept here because Back from the location step mounts it
   * again: starting over from the defaults would make a private runner public.
   */
  const [socialChoices, setSocialChoices] = useState<SocialChoices>();
  const runsPrivate =
    socialChoices !== undefined &&
    runsReach(socialChoices.profile, socialChoices.runs) === 'only_me';
  const legal = legalLinks((page) => api.legalPageUrl(page));

  // A returning runner's switch starts off even if their saved preference is on.
  // Never overwrite that preference just because they skipped location.
  const savingEnds = useRef(false);
  const [endSave, setEndSave] = useState<'idle' | 'saving' | 'failed'>('idle');
  const finishOnboarding = async () => {
    if (savingEnds.current) return;
    if (state.hideStartFinish) {
      savingEnds.current = true;
      setEndSave('saving');
      try {
        await api.savePrivacySettings({ trimStartFinish: true });
      } catch {
        setEndSave('failed');
        return;
      } finally {
        savingEnds.current = false;
      }
    }
    dispatch({ type: 'finish' });
  };
  const [authNotice, setAuthNotice] = useState<string>();
  const registering = state.accountMode === 'register';
  const problems =
    pending?.provider === 'google'
      ? googleDetailsProblems(state)
      : pending?.provider === 'apple'
        ? appleDetailsProblems(state)
        : accountFieldProblems(state);
  const updateField = (field: AccountField, update: Omit<AccountUpdate, 'type'>) => {
    if (authError && (!authError.field || authError.field === field)) setAuthError(undefined);
    dispatch({ type: 'updateAccount', ...update });
  };
  const openAccount = (mode: AccountMode) => {
    setPending(undefined);
    setAuthError(undefined);
    setAuthNotice(undefined);
    setShowPassword(false);
    setSubmitted(false);
    dispatch({ type: 'startAccount', mode });
  };
  const fieldMessage = (field: AccountField) => {
    const problem = authError?.field === field ? authError.message : submitted && problems[field];
    if (!problem) return null;
    return (
      <Text accessibilityLiveRegion="polite" style={styles.accountFieldError}>
        {problem}
      </Text>
    );
  };
  const emailConflict = authError?.kind === 'account-exists';
  const validateSubmission = () => {
    setSubmitted(true);
    setAuthError(undefined);
    return Object.keys(problems).length === 0;
  };
  /**
   * What the runner chose before the account existed: the name typed at sign-up
   * and the picked mascot. Best effort: the username and initials stand in
   * until it's saved, and both can be changed in Profile.
   */
  const saveNewProfile = async () => {
    const displayName = state.name.trim();
    if (!displayName && !welcome.crew) return;
    await api
      .updateProfile({
        ...(displayName ? { displayName } : {}),
        ...(welcome.crew ? { cosmetic: { avatarKey: avatarKeyFor(welcome.crew) } } : {})
      })
      .catch(() => undefined);
  };
  const authenticate = async () => {
    if (loading || !validateSubmission()) return;
    const identity = signInIdentifier(state.email);
    if (!identity) return;
    setLoading(true);
    try {
      const session =
        state.accountMode === 'login'
          ? await api.login({ ...identity, password: state.password })
          : await api.register({
              email: state.email.trim(),
              password: state.password,
              dateOfBirth: dateOfBirthFrom(state)!,
              username: normalizeUsername(state.username),
              policyVersion: LEGAL_POLICY_VERSION
            });
      onAuthenticated(session);
      if (state.accountMode === 'register') await saveNewProfile();
      // A sign-in skips the run-map step when location is already allowed, so
      // read it now rather than trust a check from when the screen opened.
      if (state.accountMode === 'login') await reconcileLocationPermission().catch(() => undefined);
      dispatch({ type: 'authenticationSucceeded' });
    } catch (error) {
      if (error instanceof AuthFailure) {
        const field =
          error.registrationIssue?.field ??
          (error.kind === 'account-exists'
            ? 'email'
            : error.kind === 'username-taken'
              ? 'username'
              : undefined);
        const message =
          registering && error.kind === 'invalid-request' && !field
            ? "We couldn't create your account. Try again in a moment."
            : error.message;
        setAuthError({ message, ...(field ? { field } : {}), kind: error.kind });
      } else {
        setAuthError({
          message: failureMessage(
            error,
            registering
              ? "Couldn't create your account. Try again."
              : "Couldn't sign in. Try again."
          )
        });
      }
    } finally {
      setLoading(false);
    }
  };
  const showAuthFailure = (error: unknown, fallback: string) => {
    if (error instanceof AuthFailure) {
      const field =
        error.registrationIssue?.field ??
        (error.kind === 'username-taken' ? ('username' as const) : undefined);
      setAuthError({ message: error.message, ...(field ? { field } : {}), kind: error.kind });
    } else {
      setAuthError({ message: failureMessage(error, fallback) });
    }
  };
  const finishProvider = async (
    session: Awaited<ReturnType<MobileApiClient['login']>>,
    created: boolean
  ) => {
    onAuthenticated(session);
    if (created) await saveNewProfile();
    if (!created) await reconcileLocationPermission().catch(() => undefined);
    // Clear the proof and move on in the same render. Clearing it first put
    // the email sign-up form on screen while the name saved.
    setPending(undefined);
    dispatch({ type: 'providerSucceeded', created });
  };
  const askForDetails = (signUp: PendingSignUp, name: string | undefined) => {
    setSubmitted(false);
    if (!state.name.trim() && name) dispatch({ type: 'updateAccount', name: name.slice(0, 40) });
    setPending(signUp);
  };
  const continueWithApple = async () => {
    if (loading) return;
    setAuthError(undefined);
    setAuthNotice(undefined);
    setLoading(true);
    try {
      const outcome = await apple.requestCredential();
      if (outcome.kind !== 'token') {
        const problem = appleTokenProblem(outcome);
        if (problem) setAuthError({ message: problem });
        return;
      }
      const result = await api.appleSignIn(outcome.credential);
      if (result.status === 'signed-in') {
        await finishProvider(result.session, result.created);
        return;
      }
      const { identityToken, nonce } = outcome.credential;
      askForDetails(
        { provider: 'apple', proof: { identityToken, nonce, grant: result.grant } },
        outcome.name
      );
    } catch (error) {
      showAuthFailure(error, "Couldn't sign in with Apple. Try again.");
    } finally {
      setLoading(false);
    }
  };
  const continueWithGoogle = async () => {
    if (loading) return;
    setAuthError(undefined);
    setAuthNotice(undefined);
    setLoading(true);
    try {
      const outcome = await google.requestIdToken();
      if (outcome.kind !== 'token') {
        const problem = googleTokenProblem(outcome);
        if (problem) setAuthError({ message: problem });
        return;
      }
      const result = await api.googleSignIn({ idToken: outcome.idToken });
      if (result.status === 'signed-in') {
        await finishProvider(result.session, result.created);
        return;
      }
      // New to TURFR: ask for what Google doesn't give us, then send again.
      askForDetails({ provider: 'google', idToken: outcome.idToken }, outcome.name);
    } catch (error) {
      showAuthFailure(error, "Couldn't sign in with Google. Try again.");
    } finally {
      setLoading(false);
    }
  };
  const submitDetails = async () => {
    if (!pending || loading || !validateSubmission()) return;
    setLoading(true);
    try {
      const details = {
        dateOfBirth: dateOfBirthFrom(state)!,
        username: normalizeUsername(state.username)
      };
      const result =
        pending.provider === 'google'
          ? await api.googleSignIn({ idToken: pending.idToken, ...details })
          : await api.appleSignIn({ ...pending.proof, ...details });
      if (result.status === 'signed-in') await finishProvider(result.session, result.created);
      else setAuthError({ message: "Couldn't create your account. Try again." });
    } catch (error) {
      // The proof runs out (Google's after an hour). Start over with a new one.
      if (error instanceof AuthFailure && error.kind === 'invalid-credentials') {
        setPending(undefined);
        setSubmitted(false);
        setAuthError({
          message: pending.provider === 'google' ? GOOGLE_TOKEN_EXPIRED : APPLE_TOKEN_EXPIRED
        });
      } else {
        showAuthFailure(error, "Couldn't create your account. Try again.");
      }
    } finally {
      setLoading(false);
    }
  };
  const reconcileLocationPermission = useCallback(async () => {
    const permission = await Location.getForegroundPermissionsAsync();
    dispatch({ type: 'locationChecked', status: getLocationPermissionState(permission) });
    return permission;
  }, [dispatch]);
  const requestLocation = async () => {
    try {
      await askForLocation();
    } catch {
      // The prompt couldn't be shown: the next screen still offers a way in.
      dispatch({ type: 'setLocation', status: 'denied' });
    }
  };
  const askForLocation = async () => {
    const currentPermission = await Location.getForegroundPermissionsAsync();
    const currentStatus = getLocationPermissionState(currentPermission);

    if (currentStatus === 'granted') {
      dispatch({ type: 'setLocation', status: 'granted' });
      return;
    }
    if (currentStatus === 'blocked') {
      dispatch({ type: 'setLocation', status: 'blocked' });
      await Linking.openSettings();
      return;
    }

    const requestedPermission = await Location.requestForegroundPermissionsAsync();
    dispatch({
      type: 'setLocation',
      status: getLocationPermissionState(requestedPermission)
    });
  };

  // Known before the location step opens, so it draws with the right button
  // first time rather than swapping "Allow location" for "Continue" a moment in.
  useEffect(() => {
    void reconcileLocationPermission();
  }, [reconcileLocationPermission]);
  useEffect(() => {
    if (state.step !== 'privacy' && state.step !== 'location-denied') return;

    void reconcileLocationPermission();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void reconcileLocationPermission();
    });
    return () => subscription.remove();
  }, [reconcileLocationPermission, state.step]);

  const newAccountFields = (
    <>
      <Text style={styles.fieldLabel}>
        {pending?.provider === 'apple' ? 'Display name (optional)' : 'Display name'}
      </Text>
      <TextInput
        accessibilityLabel="Display name"
        autoCapitalize="words"
        editable={!loading}
        value={state.name}
        onChangeText={(name) => updateField('name', { name })}
        style={[styles.input, styles.accountInput]}
      />
      {fieldMessage('name')}
      <Text style={styles.fieldLabel}>Username</Text>
      <TextInput
        accessibilityLabel="Username"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!loading}
        value={state.username}
        onChangeText={(username) => updateField('username', { username })}
        style={[styles.input, styles.accountInput]}
      />
      {fieldMessage('username')}
      <Text style={styles.fieldLabel}>Date of birth</Text>
      <View style={styles.filterRow}>
        <TextInput
          accessibilityLabel="Day of birth"
          keyboardType="number-pad"
          maxLength={2}
          editable={!loading}
          value={state.birthDay}
          onChangeText={(birthDay) => updateField('birthDate', { birthDay })}
          placeholder="DD"
          placeholderTextColor={tokens.text.secondary}
          style={[styles.input, styles.accountInput, styles.flexCopy]}
        />
        <TextInput
          accessibilityLabel="Month of birth"
          keyboardType="number-pad"
          maxLength={2}
          editable={!loading}
          value={state.birthMonth}
          onChangeText={(birthMonth) => updateField('birthDate', { birthMonth })}
          placeholder="MM"
          placeholderTextColor={tokens.text.secondary}
          style={[styles.input, styles.accountInput, styles.flexCopy]}
        />
        <TextInput
          accessibilityLabel="Year of birth"
          keyboardType="number-pad"
          maxLength={4}
          editable={!loading}
          value={state.birthYear}
          onChangeText={(birthYear) => updateField('birthDate', { birthYear })}
          placeholder="YYYY"
          placeholderTextColor={tokens.text.secondary}
          style={[styles.input, styles.accountInput, styles.flexCopy]}
        />
      </View>
      {fieldMessage('birthDate')}
    </>
  );
  const legalAgreement = (
    <View style={styles.legalAgreement}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: state.acceptedLegal }}
        accessibilityLabel={SIGN_UP_AGREEMENT}
        disabled={loading}
        onPress={() => dispatch({ type: 'setAcceptedLegal', value: !state.acceptedLegal })}
        style={styles.checkRow}
      >
        <View style={[styles.checkbox, state.acceptedLegal && styles.checkboxChecked]}>
          {state.acceptedLegal ? <Text style={styles.checkMark}>✓</Text> : null}
        </View>
        <Text style={styles.checkCopy}>{SIGN_UP_AGREEMENT}</Text>
      </Pressable>
      {fieldMessage('terms')}
      {legal.length > 0 && (
        <View style={styles.legalLinks}>
          {legal.map((link) => (
            <Pressable
              key={link.page}
              accessibilityRole="link"
              accessibilityLabel={link.label}
              onPress={() => void Linking.openURL(link.url)}
              style={({ pressed }) => [styles.legalLink, pressed && styles.buttonPressed]}
            >
              <Text style={styles.legalLinkLabel}>{link.label}</Text>
              <Chevron direction="forward" color={tokens.text.secondary} size={16} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
  const providerButtons =
    apple.available() || google.available() ? (
      <>
        {apple.available() && (
          <AppleSignInButton disabled={loading} onPress={() => void continueWithApple()} />
        )}
        {google.available() && (
          <GoogleSignInButton disabled={loading} onPress={() => void continueWithGoogle()} />
        )}
        <View style={styles.formDivider}>
          <View style={styles.formDividerLine} />
          <Text style={styles.rowDetail}>{registering ? 'Or use email' : 'Or use a password'}</Text>
          <View style={styles.formDividerLine} />
        </View>
      </>
    ) : null;

  return (
    <>
      <StatusBar style={statusBarStyleFor(colorScheme)} />
      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={[
            styles.onboardingContent,
            state.step === 'welcome' && styles.welcomeContent
          ]}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!dragging}
        >
          {state.step === 'welcome' && (
            <WelcomeScreen
              state={welcome}
              onChange={setWelcome}
              legal={legal}
              onOpenLegal={(url) => void Linking.openURL(url)}
              onGetStarted={() => openAccount('register')}
              onSignIn={() => openAccount('login')}
              onDragging={setDragging}
            />
          )}
          {state.step === 'account' && recovering && (
            <AccountRecoveryScreen
              api={api}
              kind="forgot-password"
              initialEmail={state.email}
              onBack={() => setRecovering(false)}
              onDone={() => {
                setRecovering(false);
                setAuthNotice('Password changed. Sign in with your new password.');
              }}
            />
          )}
          {state.step === 'account' && !recovering && pending && (
            <>
              <StepHeader
                step="STEP 1 OF 3"
                onBack={() => {
                  if (loading) return;
                  setPending(undefined);
                  setSubmitted(false);
                  setAuthError(undefined);
                }}
              />
              <FormHeading
                branded
                title={GOOGLE_DETAILS_TITLE}
                description={
                  pending.provider === 'google' ? GOOGLE_DETAILS_LEAD : APPLE_DETAILS_LEAD
                }
              />
              <View style={styles.formPanel}>
                {newAccountFields}
                {legalAgreement}
                {authError && !authError.field && (
                  <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                    {authError.message}
                  </Text>
                )}
                <PrimaryButton
                  label={loading ? 'Creating account…' : 'Create account'}
                  accessibilityLabel="Create account"
                  disabled={loading}
                  onPress={() => void submitDetails()}
                />
              </View>
            </>
          )}
          {state.step === 'account' && !recovering && !pending && (
            <>
              <StepHeader
                step={registering ? 'Step 1 of 3' : ''}
                onBack={() => {
                  if (!loading) dispatch({ type: 'back' });
                }}
              />
              <FormHeading branded title={registering ? 'Create your account' : 'Sign in'} />
              <View style={styles.formPanel}>
                {providerButtons}
                {state.accountMode === 'register' && newAccountFields}
                <Text style={styles.fieldLabel}>{registering ? 'Email' : 'Email or username'}</Text>
                <TextInput
                  accessibilityLabel={registering ? 'Email address' : 'Email or username'}
                  autoCapitalize="none"
                  autoComplete={registering ? 'email' : 'username'}
                  autoCorrect={false}
                  editable={!loading}
                  keyboardType="email-address"
                  value={state.email}
                  onChangeText={(email) => updateField('email', { email })}
                  style={[styles.input, styles.accountInput]}
                />
                {fieldMessage('email')}
                {emailConflict && (
                  <Pressable
                    hitSlop={TEXT_TAP_SLOP}
                    accessibilityRole="button"
                    onPress={() => openAccount('login')}
                  >
                    <Text style={styles.textButton}>Sign in with this email</Text>
                  </Pressable>
                )}
                <Text style={styles.fieldLabel}>Password</Text>
                <View style={styles.passwordRow}>
                  <TextInput
                    accessibilityLabel="Password"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete={registering ? 'new-password' : 'current-password'}
                    editable={!loading}
                    secureTextEntry={!showPassword}
                    value={state.password}
                    onChangeText={(password) => updateField('password', { password })}
                    style={[styles.input, styles.passwordInput]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    onPress={() => setShowPassword((visible) => !visible)}
                    style={styles.passwordToggle}
                  >
                    <AnimatedIconSwap
                      name={showPassword ? 'eye-off' : 'eye'}
                      color={tokens.text.secondary}
                    />
                  </Pressable>
                </View>
                {fieldMessage('password')}
                {authNotice && !authError ? (
                  <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
                    {authNotice}
                  </Text>
                ) : null}
                {state.accountMode === 'login' && (
                  <View style={styles.formLinkRow}>
                    <Pressable
                      accessibilityRole="button"
                      style={styles.formLink}
                      disabled={loading}
                      onPress={() => {
                        setAuthError(undefined);
                        setSubmitted(false);
                        setRecovering(true);
                      }}
                    >
                      <Text style={styles.textButton}>Forgot password?</Text>
                    </Pressable>
                  </View>
                )}
                {state.accountMode === 'register' && legalAgreement}
                {authError && !authError.field && (
                  <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                    {authError.message}
                  </Text>
                )}
                <PrimaryButton
                  label={
                    loading
                      ? registering
                        ? 'Creating account…'
                        : 'Signing in…'
                      : registering
                        ? 'Create account'
                        : 'Sign in'
                  }
                  disabled={loading}
                  accessibilityLabel={registering ? 'Create account' : 'Sign in'}
                  onPress={() => void authenticate()}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={loading}
                onPress={() => openAccount(registering ? 'login' : 'register')}
                style={styles.formFooter}
              >
                <Text style={styles.textButton}>
                  {state.accountMode === 'login'
                    ? 'Need an account? Create one'
                    : 'Already have an account? Sign in'}
                </Text>
              </Pressable>
            </>
          )}
          {state.step === 'social' && (
            <OnboardingSocialStep
              api={api}
              name={state.name.trim() || normalizeUsername(state.username)}
              username={normalizeUsername(state.username)}
              avatarKey={avatarKeyFor(welcome.crew)}
              initial={socialChoices}
              onDone={(choices) => {
                setSocialChoices(choices);
                dispatch({ type: 'socialDone' });
              }}
            />
          )}
          {endSave === 'saving' && (
            <Text accessibilityLiveRegion="polite" style={styles.lead}>
              Saving your choice…
            </Text>
          )}
          {endSave === 'failed' && (
            <>
              <StepHeader step="Location" onBack={() => setEndSave('idle')} />
              <Text accessibilityLiveRegion="assertive" style={styles.lead}>
                We couldn’t confirm that your start and finish are hidden. Try again.
              </Text>
              <PrimaryButton label="Try again" onPress={() => void finishOnboarding()} />
            </>
          )}
          {state.step === 'privacy' && endSave === 'idle' && (
            <OnboardingLocationStep
              step={state.accountMode === 'login' ? 'Step 2 of 2' : 'Step 3 of 3'}
              hideEnds={state.hideStartFinish}
              runsPrivate={runsPrivate}
              locationOn={state.location === 'granted'}
              onHideEnds={(value) => dispatch({ type: 'setHideStartFinish', value })}
              onBack={() => dispatch({ type: 'back' })}
              onContinue={() =>
                state.location === 'granted' ? void finishOnboarding() : void requestLocation()
              }
              onSkip={() => void finishOnboarding()}
            />
          )}
          {state.step === 'location-denied' && endSave === 'idle' && (
            <>
              <StepHeader step="Location" onBack={() => dispatch({ type: 'back' })} />
              <FormHeading branded title="You can keep browsing" />
              <Text style={styles.lead}>
                Without location, TURFR can’t map your runs or show nearby quests. You can turn it
                on whenever you want to run.
              </Text>
              {state.location === 'blocked' && (
                <Text style={styles.privateNote}>
                  Location is off for TURFR. Turn it on in Settings, then come back.
                </Text>
              )}
              <PrimaryButton
                label={
                  state.location === 'blocked' ? 'Open location settings' : 'Try location again'
                }
                onPress={() => void requestLocation()}
              />
              <Pressable
                hitSlop={TEXT_TAP_SLOP}
                accessibilityRole="button"
                onPress={() => void finishOnboarding()}
              >
                <Text style={styles.textButton}>Continue without location</Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
    </>
  );
}
