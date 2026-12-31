import { StatusBar } from 'expo-status-bar';
import { failureMessage } from '../failure-copy';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { AppState, Linking, ScrollView } from 'react-native';
import { Pressable } from '../components/Pressable';
// Not React Native's own, which insets nothing on Android's edge-to-edge screens.
import { GlassScreen } from '../components/GlassScreen';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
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
  APPLE_TOKEN_EXPIRED,
  appleTokenProblem,
  type AppleCredential,
  type AppleTokenSource
} from '../apple-sign-in-model';
import { googleTokens } from '../google-sign-in';
import { FormHeading } from '../components/FormHeading';
import {
  GOOGLE_TOKEN_EXPIRED,
  googleTokenProblem,
  type GoogleTokenSource
} from '../google-sign-in-model';
import { OnboardingLocationStep } from './OnboardingLocationStep';
import { SignInStep } from './SignInStep';
import { SignUpSteps } from './SignUpSteps';
import {
  anotherUsername,
  stepAsking,
  stepBefore,
  stepHasProblems,
  suggestUsername,
  type SignUpStep
} from './sign-up-model';
import { OnboardingSocialStep } from './OnboardingSocialStep';
import { WelcomeScreen } from './WelcomeScreen';
import { initialWelcomeState } from './welcome-model';
import { avatarKeyFor } from '../crew';
import { AccountRecoveryScreen } from './AccountRecoveryScreen';
import { legalLinks } from './legal-model';
import { LEGAL_POLICY_VERSION, normalizeUsername } from '@runsphere/domain';
import type {
  AccountFieldName,
  AccountMode,
  initialOnboardingState,
  onboardingReducer
} from '../onboarding';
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

/** A slow lookup must not hold up sign-up: Create account checks the name again. */
const USERNAME_CHECK_MS = 3_000;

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
  const { colorScheme } = useAppTheme();
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<{
    message: string;
    field?: AccountFieldName;
    kind?: AuthFailure['kind'];
  }>();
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
  const [signUpStep, setSignUpStep] = useState<SignUpStep>('join');
  /** The username is a field to edit. Until then it follows the name typed. */
  const [usernameOpen, setUsernameOpen] = useState(false);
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
  const signingUp = registering || pending !== undefined;
  /** Whether there is more than email to choose from. */
  const choice = apple.available() || google.available();
  const goTo = (step: SignUpStep) => {
    setSubmitted(false);
    setSignUpStep(step);
  };
  const updateField = (field: AccountFieldName, update: Omit<AccountUpdate, 'type'>) => {
    if (authError && (!authError.field || authError.field === field)) setAuthError(undefined);
    dispatch({ type: 'updateAccount', ...update });
  };
  const openAccount = (mode: AccountMode) => {
    setPending(undefined);
    setAuthError(undefined);
    setAuthNotice(undefined);
    goTo(choice ? 'join' : 'email');
    dispatch({ type: 'startAccount', mode });
  };
  /** What to say beside each field, once the runner has tried to move on. */
  const shown: Partial<Record<AccountFieldName, string>> = {
    ...(submitted ? problems : {}),
    ...(authError?.field ? { [authError.field]: authError.message } : {})
  };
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
  /** Offers another username like the one that is gone, and says so beside it. */
  const offerAnotherUsername = (taken: string) => {
    dispatch({ type: 'updateAccount', username: anotherUsername(taken, Math.random()) });
    setUsernameOpen(true);
    goTo('name');
    setAuthError({ message: `@${taken} is taken. How about this one?`, field: 'username' });
  };
  /** The server's answer, on the screen that asks for whatever it was about. */
  const showSignUpFailure = (
    message: string,
    field: AccountFieldName | undefined,
    kind?: AuthFailure['kind']
  ) => {
    if (kind === 'username-taken') {
      offerAnotherUsername(normalizeUsername(state.username));
      return;
    }
    // A Google or Apple sign-up has no email screen to go back to.
    const asked = pending && (field === 'email' || field === 'password') ? undefined : field;
    if (asked) goTo(stepAsking(asked));
    setAuthError({ message, ...(asked ? { field: asked } : {}), ...(kind ? { kind } : {}) });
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
        if (registering) showSignUpFailure(message, field, error.kind);
        else setAuthError({ message, ...(field ? { field } : {}), kind: error.kind });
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
      if (pending) showSignUpFailure(error.message, error.registrationIssue?.field, error.kind);
      else setAuthError({ message: error.message, kind: error.kind });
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
  const changeName = (name: string) =>
    updateField('name', { name, ...(usernameOpen ? {} : { username: suggestUsername(name) }) });
  const askForDetails = (signUp: PendingSignUp, name: string | undefined) => {
    if (!state.name.trim() && name) changeName(name.slice(0, 40));
    // With no name to suggest one from, the username is asked for outright.
    if (!state.name.trim() && !name) setUsernameOpen(true);
    setPending(signUp);
    goTo('name');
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
        goTo('join');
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
  /** Finds out now, rather than after the birthday, that a username is gone. */
  const checkUsername = async () => {
    const username = normalizeUsername(state.username);
    setLoading(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([
      api.checkUsername(username).catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), USERNAME_CHECK_MS);
      })
    ]);
    clearTimeout(timer);
    setLoading(false);
    if (answer?.available === false) offerAnotherUsername(username);
    else goTo('birthday');
  };
  const continueSignUp = async () => {
    if (loading) return;
    setAuthError(undefined);
    if (stepHasProblems(signUpStep, problems)) {
      setSubmitted(true);
      if (problems.username && !problems.name) setUsernameOpen(true);
      return;
    }
    if (signUpStep === 'email') goTo('name');
    else if (signUpStep === 'name') await checkUsername();
    else if (pending) await submitDetails();
    else await authenticate();
  };
  const backFromSignUp = () => {
    if (loading) return;
    setAuthError(undefined);
    const before = stepBefore(signUpStep, { provider: pending !== undefined, choice });
    if (before) goTo(before);
    // Back out of a Google or Apple sign-up, to choose again.
    if (before === 'join') setPending(undefined);
    if (!before) dispatch({ type: 'back' });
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

  return (
    <>
      <StatusBar style={statusBarStyleFor(colorScheme)} />
      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={[
            styles.onboardingContent,
            (state.step === 'welcome' ||
              state.step === 'social' ||
              (state.step === 'account' && !recovering && signingUp)) &&
              styles.welcomeContent
          ]}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!dragging}
        >
          {state.step === 'welcome' && (
            <WelcomeScreen
              state={welcome}
              onChange={setWelcome}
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
          {state.step === 'account' && !recovering && signingUp && (
            <SignUpSteps
              key={signUpStep}
              step={signUpStep}
              draft={state}
              busy={loading}
              problems={shown}
              error={authError && !authError.field ? authError.message : undefined}
              emailTaken={authError?.kind === 'account-exists'}
              nameOptional={pending?.provider === 'apple'}
              usernameOpen={usernameOpen}
              legal={legal}
              onChange={(field, update) =>
                field === 'name' ? changeName(update.name ?? '') : updateField(field, update)
              }
              onEditUsername={() => setUsernameOpen(true)}
              onAcceptLegal={(value) => dispatch({ type: 'setAcceptedLegal', value })}
              onOpenLegal={(url) => void Linking.openURL(url)}
              onApple={apple.available() ? () => void continueWithApple() : undefined}
              onGoogle={google.available() ? () => void continueWithGoogle() : undefined}
              onEmail={() => {
                setAuthError(undefined);
                goTo('email');
              }}
              onContinue={() => void continueSignUp()}
              onSignIn={() => openAccount('login')}
              onBack={backFromSignUp}
            />
          )}
          {state.step === 'account' && !recovering && !signingUp && (
            <SignInStep
              identifier={state.email}
              password={state.password}
              busy={loading}
              problems={{ identifier: shown.email, password: shown.password }}
              notice={authError ? undefined : authNotice}
              error={authError && !authError.field ? authError.message : undefined}
              onIdentifier={(email) => updateField('email', { email })}
              onPassword={(password) => updateField('password', { password })}
              onSubmit={() => void authenticate()}
              onApple={apple.available() ? () => void continueWithApple() : undefined}
              onGoogle={google.available() ? () => void continueWithGoogle() : undefined}
              onForgot={() => {
                setAuthError(undefined);
                setSubmitted(false);
                setRecovering(true);
              }}
              onCreateAccount={() => openAccount('register')}
              onBack={() => {
                if (!loading) dispatch({ type: 'back' });
              }}
            />
          )}
          {state.step === 'social' && (
            <OnboardingSocialStep api={api} onDone={() => dispatch({ type: 'socialDone' })} />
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
              hideEnds={state.hideStartFinish}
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
