import { StatusBar } from 'expo-status-bar';
import { failureMessage } from '../failure-copy';
import { useEffect, useState } from 'react';
import type React from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
// Not React Native's own, which insets nothing on Android's edge-to-edge screens.
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { statusBarStyleFor } from '../theme/theme-state';
import type { MobileApiClient } from '../api-client';
import { AuthFailure } from '../auth-failure';
import {
  accountFieldProblems,
  dateOfBirthFrom,
  googleDetailsProblems,
  signInIdentifier
} from '../onboarding';
import { googleTokens } from '../google-sign-in';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { Chevron } from '../components/Chevron';
import { FormHeading } from '../components/FormHeading';
import {
  GOOGLE_TOKEN_EXPIRED,
  googleTokenProblem,
  type GoogleTokenSource
} from '../google-sign-in-model';
import { OnboardingSocialStep } from './OnboardingSocialStep';
import { WelcomeScreen } from './WelcomeScreen';
import { AccountRecoveryScreen } from './AccountRecoveryScreen';
import { SIGN_UP_AGREEMENT, legalLinks } from './legal-model';
import { LEGAL_POLICY_VERSION, normalizeUsername } from '@runsphere/domain';
import type {
  AccountMode,
  SetupDraft,
  SignupDraft,
  SignupPage,
  initialOnboardingState,
  onboardingReducer
} from '../onboarding';
import { PrimaryButton, StepHeader } from '../components/primitives';
import { KeyboardSafe } from '../components/ScreenShell';
import { useAppStyles } from '../components/styles';

type AccountField = keyof ReturnType<typeof accountFieldProblems>;
type AccountUpdate = Extract<Parameters<typeof onboardingReducer>[1], { type: 'updateAccount' }>;

export function Onboarding({
  state,
  dispatch,
  api,
  onAuthenticated,
  onSetupDone,
  onSetupProgress,
  saveDraft,
  enableNotifications,
  google = googleTokens
}: {
  state: typeof initialOnboardingState;
  api: MobileApiClient;
  /** Where Google ID tokens come from; the native SDK unless a test says otherwise. */
  google?: GoogleTokenSource;
  dispatch: React.Dispatch<Parameters<typeof onboardingReducer>[1]>;
  onAuthenticated: (
    session: Awaited<ReturnType<MobileApiClient['login']>>,
    created: boolean
  ) => void | Promise<void>;
  onSetupDone?: () => Promise<void>;
  onSetupProgress?: (draft: SetupDraft) => Promise<void>;
  saveDraft?: (draft?: SignupDraft) => Promise<void>;
  enableNotifications?: () => Promise<boolean>;
}) {
  const styles = useAppStyles();
  const { colorScheme, tokens } = useAppTheme();
  const [loading, setLoading] = useState(false);
  const [signupPage, setSignupPage] = useState<SignupPage>(state.draftPage ?? 'email');
  const [handleCheck, setHandleCheck] = useState<{
    username: string;
    status: 'available' | 'taken' | 'offline';
  }>();

  const [authError, setAuthError] = useState<{
    message: string;
    field?: AccountField;
    kind?: AuthFailure['kind'];
  }>();
  const [showPassword, setShowPassword] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  /** Forgot password replaces the sign-in form until it's done or backed out of. */
  const [recovering, setRecovering] = useState(false);
  /**
   * A Google sign-in that still needs sign-up details (ADR-0018): the server
   * answered `needs-details`, and this token is sent again with them. Kept
   * only in memory and only for this step.
   */
  const [googleToken, setGoogleToken] = useState<string>();
  const [googleAccountId, setGoogleAccountId] = useState<string>();
  const [googleDraft, setGoogleDraft] = useState(state.googleDraft);
  const legal = legalLinks((page) => api.legalPageUrl(page));

  const [authNotice, setAuthNotice] = useState<string>();
  const registering = state.accountMode === 'register';
  const problems = googleToken ? googleDetailsProblems(state) : accountFieldProblems(state);
  const moveSignup = (page: SignupPage) => {
    setSignupPage(page);
    if (googleToken && !googleAccountId) return;
    const draft =
      page === 'email'
        ? undefined
        : {
            page,
            email: googleToken ? '' : state.email,
            name: state.name,
            username: state.username,
            ...(googleToken && googleAccountId ? { googleAccountId } : {})
          };
    if (googleToken || !draft) setGoogleDraft(draft);
    void saveDraft?.(draft).catch(() => undefined);
  };
  const username = normalizeUsername(state.username);
  const usernameTaken =
    authError?.kind === 'username-taken' ||
    (handleCheck?.username === username && handleCheck.status === 'taken');
  const { username: usernameProblem } = problems;
  const checkingUsername = !usernameProblem && handleCheck?.username !== username;
  useEffect(() => {
    if (signupPage !== 'handle' || usernameProblem || !username) return;
    let active = true;
    const check = setTimeout(() => {
      void api.checkUsername(username).then(
        ({ available }) => {
          if (active) setHandleCheck({ username, status: available ? 'available' : 'taken' });
        },
        () => {
          if (active) setHandleCheck({ username, status: 'offline' });
        }
      );
    }, 400);
    return () => {
      active = false;
      clearTimeout(check);
    };
  }, [api, signupPage, username, usernameProblem]);
  const updateField = (field: AccountField, update: Omit<AccountUpdate, 'type'>) => {
    if (authError && (!authError.field || authError.field === field)) setAuthError(undefined);
    dispatch({ type: 'updateAccount', ...update });
  };
  const openAccount = (mode: AccountMode) => {
    moveSignup('email');
    setGoogleToken(undefined);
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
      await onAuthenticated(session, registering);
      // The name typed at sign-up becomes the display name. Best effort: the
      // username already stands in until it's saved.
      if (state.accountMode === 'register' && state.name.trim())
        await api.updateProfile({ displayName: state.name.trim() }).catch(() => undefined);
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
        if (registering && field === 'username') moveSignup('handle');
        if (registering && field === 'email') moveSignup('email');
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
      if (field === 'username') setSignupPage('handle');
      setAuthError({ message: error.message, ...(field ? { field } : {}), kind: error.kind });
    } else {
      setAuthError({ message: failureMessage(error, fallback) });
    }
  };
  const finishGoogle = async (
    session: Awaited<ReturnType<MobileApiClient['login']>>,
    created: boolean
  ) => {
    await onAuthenticated(session, created);
    if (created && state.name.trim())
      await api.updateProfile({ displayName: state.name.trim() }).catch(() => undefined);
    // Clear the token and move on in the same render. Clearing it first put
    // the email sign-up form on screen while the name saved.
    setGoogleToken(undefined);
    dispatch({ type: 'googleSucceeded', created });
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
        await finishGoogle(result.session, result.created);
        return;
      }
      // Only restore the draft after a fresh sign-in to the same Google account.
      setSubmitted(false);
      const resumed =
        outcome.accountId && googleDraft?.googleAccountId === outcome.accountId
          ? googleDraft
          : undefined;
      const name = resumed?.name ?? outcome.name?.slice(0, 40) ?? '';
      dispatch({
        type: 'updateAccount',
        name,
        username: resumed?.username ?? '',
        ...(resumed ? {} : { birthDay: '', birthMonth: '', birthYear: '' })
      });
      if (!resumed) dispatch({ type: 'setAcceptedLegal', value: false });
      setGoogleToken(outcome.idToken);
      setGoogleAccountId(outcome.accountId);
      setSignupPage(resumed?.page ?? 'name');
      if (outcome.accountId && !resumed) {
        const draft: SignupDraft = {
          page: 'name',
          email: '',
          name,
          username: '',
          googleAccountId: outcome.accountId
        };
        setGoogleDraft(draft);
        void saveDraft?.(draft).catch(() => undefined);
      }
    } catch (error) {
      showAuthFailure(error, "Couldn't sign in with Google. Try again.");
    } finally {
      setLoading(false);
    }
  };
  const submitGoogleDetails = async () => {
    if (!googleToken || loading || !validateSubmission()) return;
    setLoading(true);
    try {
      const result = await api.googleSignIn({
        idToken: googleToken,
        dateOfBirth: dateOfBirthFrom(state)!,
        username: normalizeUsername(state.username)
      });
      if (result.status === 'signed-in') await finishGoogle(result.session, result.created);
      else setAuthError({ message: "Couldn't create your account. Try again." });
    } catch (error) {
      // Google's token lasts an hour. Past that, start over with a new one.
      if (error instanceof AuthFailure && error.kind === 'invalid-credentials') {
        setGoogleToken(undefined);
        setSubmitted(false);
        setSignupPage('email');
        setAuthError({ message: GOOGLE_TOKEN_EXPIRED });
      } else {
        showAuthFailure(error, "Couldn't create your account. Try again.");
      }
    } finally {
      setLoading(false);
    }
  };
  const birthDateFields = (
    <>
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
  const passwordField = (
    <>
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
          <Text style={styles.textButton}>{showPassword ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
      {fieldMessage('password')}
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
  const googleSignInButton = google.available() ? (
    <>
      <GoogleSignInButton disabled={loading} onPress={() => void continueWithGoogle()} />
      <View style={styles.formDivider}>
        <View style={styles.formDividerLine} />
        <Text style={styles.rowDetail}>{registering ? 'Or use email' : 'Or use a password'}</Text>
        <View style={styles.formDividerLine} />
      </View>
    </>
  ) : null;

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style={statusBarStyleFor(colorScheme)} />
      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={[
            styles.onboardingContent,
            state.step === 'welcome' && styles.welcomeContent
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {state.step === 'welcome' && (
            <WelcomeScreen
              legal={legal}
              onOpenLegal={(url) => void Linking.openURL(url)}
              onGetStarted={() => openAccount('register')}
              onSignIn={() => openAccount('login')}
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
          {state.step === 'account' &&
            !recovering &&
            (registering || googleToken) &&
            signupPage !== 'email' && (
              <>
                <StepHeader
                  step={
                    signupPage === 'name'
                      ? 'Step 1 of 7'
                      : signupPage === 'handle'
                        ? 'Step 2 of 7'
                        : 'Step 3 of 7'
                  }
                  onBack={() => {
                    if (loading) return;
                    setSubmitted(false);
                    setAuthError(undefined);
                    moveSignup(
                      signupPage === 'details'
                        ? 'handle'
                        : signupPage === 'handle'
                          ? 'name'
                          : 'email'
                    );
                    if (signupPage === 'name') setGoogleToken(undefined);
                  }}
                />
                <FormHeading
                  branded
                  title={
                    signupPage === 'name'
                      ? "What's your name?"
                      : signupPage === 'handle'
                        ? 'Claim your handle'
                        : 'Finish creating your account'
                  }
                />
                <View style={styles.formPanel}>
                  {signupPage === 'name' && (
                    <>
                      <Text style={styles.fieldLabel}>Display name</Text>
                      <TextInput
                        accessibilityLabel="Display name"
                        autoCapitalize="words"
                        editable={!loading}
                        value={state.name}
                        onChangeText={(name) => updateField('name', { name })}
                        style={[styles.input, styles.accountInput]}
                      />
                      {fieldMessage('name')}

                      <PrimaryButton
                        label="Continue"
                        onPress={() => {
                          setSubmitted(true);
                          if (!problems.name) {
                            setSubmitted(false);
                            moveSignup('handle');
                          }
                        }}
                      />
                    </>
                  )}
                  {signupPage === 'handle' && (
                    <>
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

                      {!usernameProblem && authError?.field !== 'username' && (
                        <Text style={styles.rowDetail} accessibilityLiveRegion="polite">
                          {handleCheck?.username !== username
                            ? 'Checking availability...'
                            : handleCheck.status === 'available'
                              ? 'Available'
                              : handleCheck.status === 'taken'
                                ? 'Taken. Try another handle.'
                                : "Couldn't check right now. We'll check when you create your account."}
                        </Text>
                      )}
                      {usernameTaken && (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            updateField('username', { username: `${username.slice(0, 16)}_run` })
                          }
                        >
                          <Text style={styles.textButton}>Try {username.slice(0, 16)}_run</Text>
                        </Pressable>
                      )}
                      <PrimaryButton
                        label="Continue"
                        disabled={
                          authError?.field === 'username' || usernameTaken || checkingUsername
                        }
                        onPress={() => {
                          setSubmitted(true);
                          if (!usernameProblem) {
                            setSubmitted(false);
                            moveSignup('details');
                          }
                        }}
                      />
                    </>
                  )}
                  {signupPage === 'details' && (
                    <>
                      {birthDateFields}
                      {!googleToken && passwordField}
                      {legalAgreement}
                      {authError && !authError.field && (
                        <Text style={styles.errorText} accessibilityLiveRegion="polite">
                          {authError.message}
                        </Text>
                      )}
                      <PrimaryButton
                        label={loading ? 'Creating account...' : 'Create account'}
                        accessibilityLabel="Create account"
                        disabled={loading}
                        onPress={() => void (googleToken ? submitGoogleDetails() : authenticate())}
                      />
                    </>
                  )}
                </View>
              </>
            )}
          {state.step === 'account' &&
            !recovering &&
            !googleToken &&
            (!registering || signupPage === 'email') && (
              <>
                <StepHeader
                  step=""
                  onBack={() => {
                    if (!loading) dispatch({ type: 'back' });
                  }}
                />
                <FormHeading branded title={registering ? 'Create your account' : 'Sign in'} />
                <View style={styles.formPanel}>
                  {googleSignInButton}
                  <Text style={styles.fieldLabel}>
                    {registering ? 'Email' : 'Email or username'}
                  </Text>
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
                    <Pressable accessibilityRole="button" onPress={() => openAccount('login')}>
                      <Text style={styles.textButton}>Sign in with this email</Text>
                    </Pressable>
                  )}
                  {!registering && passwordField}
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
                          ? 'Continue'
                          : 'Sign in'
                    }
                    disabled={loading}
                    accessibilityLabel={registering ? 'Continue' : 'Sign in'}
                    onPress={() => {
                      if (!registering) {
                        void authenticate();
                        return;
                      }
                      setSubmitted(true);
                      if (!problems.email) {
                        setSubmitted(false);
                        setAuthError(undefined);
                        moveSignup('name');
                      }
                    }}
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
              {...(state.setupDraft ? { initialDraft: state.setupDraft } : {})}
              {...(onSetupProgress ? { onProgress: onSetupProgress } : {})}
              {...(enableNotifications ? { enableNotifications } : {})}
              onDone={async () => {
                await onSetupDone?.();
                dispatch({ type: 'finish' });
              }}
            />
          )}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
}
