import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text, TextInput } from '../components/Text';
import type { MobileApiClient } from '../api-client';
import { BackHeader, PrimaryButton } from '../components/primitives';
import { FormHeading } from '../components/FormHeading';
import { useAppStyles } from '../components/styles';
import { signInIdentifier } from '../onboarding';
import { googleTokens } from '../google-sign-in';
import { googleTokenProblem, type GoogleTokenSource } from '../google-sign-in-model';
import { deletionProofFor, type DeletionProof } from './account-deletion-model';
import {
  BAD_LINK_NOTICE,
  EMAIL_CHANGE_GOOGLE_NOTE,
  EMAIL_CHANGE_REQUESTED_NOTICE,
  RESET_REQUESTED_NOTICE,
  emailChangeFailureMessage,
  passwordProblem,
  resetFailureMessage,
  tokenFromPasted,
  validEmail
} from './account-recovery-model';

type Api = Pick<
  MobileApiClient,
  | 'requestPasswordReset'
  | 'completePasswordReset'
  | 'requestEmailChange'
  | 'completeEmailChange'
  | 'getIdentity'
>;

export type RecoveryKind = 'forgot-password' | 'change-email';

/**
 * Password reset and email change links can finish on the web or be pasted
 * here with the same one-use token.
 */
export function AccountRecoveryScreen({
  api,
  kind,
  initialEmail = '',
  onBack,
  onDone,
  google = googleTokens
}: {
  api: Api;
  kind: RecoveryKind;
  initialEmail?: string;
  onBack: () => void;
  /** Called after the reset or change completes; the caller decides where next. */
  onDone: () => void;
  google?: GoogleTokenSource;
}) {
  const styles = useAppStyles();
  const forgot = kind === 'forgot-password';
  const [step, setStep] = useState<'ask' | 'finish'>('ask');
  const [email, setEmail] = useState(initialEmail);
  const [pasted, setPasted] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // Changing the address needs proof it is still the owner: the password, or
  // Google for an account made with Google that has none.
  const [currentPassword, setCurrentPassword] = useState('');
  const [proof, setProof] = useState<DeletionProof>('password');
  const identity = forgot ? signInIdentifier(email) : undefined;

  useEffect(() => {
    if (forgot) return;
    let current = true;
    void api
      .getIdentity()
      .then((account) => {
        if (current) setProof(deletionProofFor(account));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, forgot]);

  const askForChange = async (newEmail: string) => {
    if (proof === 'password') {
      await api.requestEmailChange(newEmail, { password: currentPassword });
      return true;
    }
    const outcome = await google.requestIdToken();
    if (outcome.kind !== 'token') {
      const problem = googleTokenProblem(outcome);
      if (problem) setNotice(problem);
      return false;
    }
    await api.requestEmailChange(newEmail, { googleIdToken: outcome.idToken });
    return true;
  };

  const ask = async () => {
    if (forgot && !identity) return;
    setBusy(true);
    try {
      const sent = identity
        ? (await api.requestPasswordReset(identity), true)
        : await askForChange(email.trim());
      if (sent) {
        setCurrentPassword('');
        setNotice(forgot ? RESET_REQUESTED_NOTICE : EMAIL_CHANGE_REQUESTED_NOTICE);
        setStep('finish');
      }
    } catch (error) {
      setNotice(forgot ? resetFailureMessage(error) : emailChangeFailureMessage(error, proof));
    }
    setBusy(false);
  };

  const finish = async () => {
    const token = tokenFromPasted(pasted);
    if (!token) {
      setNotice(BAD_LINK_NOTICE);
      return;
    }
    if (forgot) {
      const problem = passwordProblem(password, confirm);
      if (problem) {
        setNotice(problem);
        return;
      }
    }
    setBusy(true);
    try {
      if (forgot) await api.completePasswordReset(token, password);
      else await api.completeEmailChange(token);
      onDone();
    } catch (error) {
      setNotice(forgot ? resetFailureMessage(error) : emailChangeFailureMessage(error));
    }
    setBusy(false);
  };

  const input = (
    label: string,
    value: string,
    onChange: (next: string) => void,
    options: { secure?: boolean; email?: boolean }
  ) => (
    <>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={options.email ? 'email-address' : 'default'}
        secureTextEntry={options.secure ?? false}
        onChangeText={onChange}
        style={[styles.input, styles.accountInput]}
        value={value}
      />
    </>
  );

  return (
    <View>
      <BackHeader label={forgot ? 'SIGN IN' : 'SETTINGS'} onBack={onBack} />
      <FormHeading
        branded={forgot}
        title={forgot ? 'Forgot your password?' : 'Change your email'}
      />
      <View style={styles.formPanel}>
        {step === 'ask' ? (
          <>
            <Text style={styles.lead}>
              {forgot
                ? "Enter your email or username. We'll send a password reset link to the email on the account."
                : "Enter your new email. We'll send a link there to confirm it."}
            </Text>
            {input(forgot ? 'Email or username' : 'New email', email, setEmail, {
              email: true
            })}
            {!forgot &&
              (proof === 'google' ? (
                <Text style={styles.lead}>{EMAIL_CHANGE_GOOGLE_NOTE}</Text>
              ) : (
                input('Current password', currentPassword, setCurrentPassword, { secure: true })
              ))}
            <PrimaryButton
              label={busy ? 'Sending…' : 'Send link'}
              disabled={
                busy ||
                (forgot
                  ? !identity
                  : !validEmail(email) || (proof === 'password' && currentPassword === ''))
              }
              onPress={() => void ask()}
            />
          </>
        ) : (
          <>
            <Text style={styles.lead}>
              {forgot
                ? 'Open the link in the email, or paste it here to set a new password.'
                : 'Paste the link from the email to finish.'}
            </Text>
            {input('Link or code from the email', pasted, setPasted, {})}
            {forgot && (
              <>
                {input('New password', password, setPassword, {
                  secure: true
                })}
                {input('Confirm new password', confirm, setConfirm, {
                  secure: true
                })}
              </>
            )}
            <PrimaryButton
              label={busy ? 'Saving…' : forgot ? 'Set new password' : 'Confirm new email'}
              disabled={busy || pasted.trim() === ''}
              onPress={() => void finish()}
            />
          </>
        )}
        {notice !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>
            {notice}
          </Text>
        )}
      </View>
    </View>
  );
}
