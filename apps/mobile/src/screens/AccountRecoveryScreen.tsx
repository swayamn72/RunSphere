import { useState } from 'react';
import { View } from 'react-native';
import { Text, TextInput } from '../components/Text';
import type { MobileApiClient } from '../api-client';
import { BackHeader, PrimaryButton } from '../components/primitives';
import { FormHeading } from '../components/FormHeading';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { signInIdentifier } from '../onboarding';
import {
  BAD_LINK_NOTICE,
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
  'requestPasswordReset' | 'completePasswordReset' | 'requestEmailChange' | 'completeEmailChange'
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
  onDone
}: {
  api: Api;
  kind: RecoveryKind;
  initialEmail?: string;
  onBack: () => void;
  /** Called after the reset or change completes; the caller decides where next. */
  onDone: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const forgot = kind === 'forgot-password';
  const [step, setStep] = useState<'ask' | 'finish'>('ask');
  const [email, setEmail] = useState(initialEmail);
  const [pasted, setPasted] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const identity = forgot ? signInIdentifier(email) : undefined;

  const ask = async () => {
    if (forgot && !identity) return;
    setBusy(true);
    try {
      if (identity) await api.requestPasswordReset(identity);
      else await api.requestEmailChange(email.trim());
      setNotice(forgot ? RESET_REQUESTED_NOTICE : EMAIL_CHANGE_REQUESTED_NOTICE);
      setStep('finish');
    } catch (error) {
      setNotice(forgot ? resetFailureMessage(error) : emailChangeFailureMessage(error));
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
    options: { placeholder: string; secure?: boolean; email?: boolean }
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
        placeholder={options.placeholder}
        placeholderTextColor={tokens.text.secondary}
        style={styles.input}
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
              placeholder: forgot ? 'Email or @username' : 'you@example.com',
              email: true
            })}
            <PrimaryButton
              label={busy ? 'Sending…' : 'Send link'}
              disabled={busy || (forgot ? !identity : !validEmail(email))}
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
            {input('Link or code from the email', pasted, setPasted, {
              placeholder: 'Paste it here'
            })}
            {forgot && (
              <>
                {input('New password', password, setPassword, {
                  placeholder: 'At least 8 characters',
                  secure: true
                })}
                {input('Confirm new password', confirm, setConfirm, {
                  placeholder: 'Type it again',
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
