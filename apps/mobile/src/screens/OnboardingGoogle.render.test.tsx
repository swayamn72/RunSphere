import React from 'react';
import { Linking } from 'react-native';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { AppleTokenSource } from '../apple-sign-in-model';
import type { GoogleTokenSource } from '../google-sign-in-model';
import { AuthFailure } from '../auth-failure';
import type { OnboardingAction, OnboardingState } from '../onboarding';

const device = vi.hoisted(() => ({
  back: undefined as (() => boolean) | undefined,
  dismissKeyboard: vi.fn()
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Pressable: native('Pressable'),
    Text: native('Text'),
    View: native('View'),
    ScrollView: native('ScrollView'),
    Switch: native('Switch'),
    Platform: { OS: 'android' },
    StyleSheet: { create: <T,>(styles: T) => styles },
    AppState: { addEventListener: () => ({ remove: () => undefined }) },
    Linking: { openURL: vi.fn(), openSettings: vi.fn() },
    BackHandler: {
      addEventListener: (_name: string, listener: () => boolean) => {
        device.back = listener;
        return { remove: () => (device.back = undefined) };
      }
    },
    Keyboard: {
      addListener: () => ({ remove: () => undefined }),
      dismiss: device.dismissKeyboard
    },
    useWindowDimensions: () => ({ width: 390, height: 844 })
  };
});
vi.mock('react-native-safe-area-context', async () => {
  const React = await import('react');
  return {
    SafeAreaView: ({ children }: { children: React.ReactNode }) =>
      React.createElement('SafeAreaView', null, children)
  };
});
vi.mock('react-native-svg', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    default: native('Svg'),
    Path: native('Path'),
    Defs: native('Defs'),
    LinearGradient: native('LinearGradient'),
    Stop: native('Stop'),
    Circle: native('Circle'),
    Rect: native('Rect'),
    Line: native('Line')
  };
});
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: async () => ({
    granted: false,
    canAskAgain: true,
    status: 'denied'
  }),
  getForegroundPermissionsAsync: async () => ({
    granted: false,
    canAskAgain: true,
    status: 'undetermined'
  })
}));
vi.mock('../components/Text', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { Text: native('Text'), TextInput: native('TextInput') };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../components/GlassScreen', () => ({
  GlassScreen: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({
    colorScheme: 'light',
    tokens: new Proxy({}, { get: () => new Proxy({}, { get: () => 'color' }) })
  })
}));
vi.mock('../theme/theme-state', () => ({ statusBarStyleFor: () => 'dark' }));
vi.mock('../components/ScreenShell', async () => {
  const React = await import('react');
  return {
    KeyboardSafe: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children)
  };
});
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    PrimaryButton: ({
      label,
      accessibilityLabel,
      onPress,
      disabled = false
    }: {
      label: string;
      accessibilityLabel?: string;
      onPress: () => void;
      disabled?: boolean;
    }) =>
      React.createElement('Pressable', {
        accessibilityLabel: accessibilityLabel ?? label,
        onPress,
        disabled
      }),
    StepHeader: ({ onBack }: { onBack: () => void }) =>
      React.createElement('Pressable', { accessibilityLabel: 'Go back', onPress: onBack })
  };
});
const welcome = vi.hoisted(() => ({
  props: undefined as undefined | { onChange: (state: unknown) => void; onGetStarted: () => void }
}));
// The real one is drawn by iOS, so a stand-in is pressed here.
vi.mock('../components/AppleSignInButton', async () => {
  const React = await import('react');
  return {
    AppleSignInButton: (props: { onPress: () => void }) =>
      React.createElement('Pressable', { ...props, accessibilityLabel: 'Continue with Apple' })
  };
});
vi.mock('./WelcomeScreen', () => ({
  WelcomeScreen: (props: NonNullable<typeof welcome.props>) => {
    welcome.props = props;
    return null;
  }
}));
vi.mock('../components/SeatedRho', () => ({
  legsOver: () => 0,
  rhoSizeFor: () => 196,
  SeatedRho: () => null
}));
vi.mock('./AccountRecoveryScreen', () => ({ AccountRecoveryScreen: () => null }));
// The steps and the reducer are the real ones.
vi.mock('./PreviewMap', () => ({ PreviewMap: () => null }));
vi.mock('../components/ToggleSwitch', () => ({ ToggleSwitch: () => null }));
vi.mock('../components/GoButton', async () => {
  const React = await import('react');
  return {
    GoButton: ({
      label,
      accessibilityLabel = label,
      onPress,
      disabled = false
    }: {
      label: string;
      accessibilityLabel?: string;
      onPress: () => void;
      disabled?: boolean;
    }) => React.createElement('Pressable', { accessibilityLabel, onPress, disabled })
  };
});

const { Onboarding } = await import('./OnboardingScreen.js');
const { TurfrMark } = await import('../components/TurfrMark.js');
const { initialOnboardingState, onboardingReducer } = await import('../onboarding.js');

/**
 * Sign-up one question at a time (ADR-0036), and ADR-0018 on it: the Google
 * button shows only where Google sign-in is available, a known account signs
 * straight in, and a new one is asked for its details before the token is sent
 * again.
 */

const google = (available = true): GoogleTokenSource => ({
  available: () => available,
  requestIdToken: vi.fn(async () => ({
    kind: 'token' as const,
    idToken: 'google-token',
    name: 'Maya'
  }))
});

const session = { accessToken: 'a', refreshToken: 'r', expiresInSeconds: 900 };

const render = async (
  api: Record<string, unknown>,
  source: GoogleTokenSource,
  initial: OnboardingState = { ...initialOnboardingState, step: 'account' },
  apple?: AppleTokenSource
) => {
  let state: OnboardingState = initial;
  const onAuthenticated = vi.fn();
  let renderer!: ReactTestRenderer;
  const stubApi = {
    legalPageUrl: () => undefined,
    checkUsername: async (username: string) => ({ username, available: true }),
    updateProfile: async () => ({}),
    ...api
  } as never;
  // Stable, like useReducer's: the screen's location effect depends on it.
  const dispatch = (action: OnboardingAction) => {
    state = onboardingReducer(state, action);
    renderer.update(view());
  };
  const view = (): React.ReactElement => (
    <Onboarding
      state={state}
      dispatch={dispatch}
      api={stubApi}
      onAuthenticated={onAuthenticated}
      google={source}
      {...(apple ? { apple } : {})}
    />
  );
  await act(async () => {
    renderer = create(view());
  });
  return { renderer, onAuthenticated, state: () => state };
};

const byLabel = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll(
    (node) => (node.props as { accessibilityLabel?: string }).accessibilityLabel === label
  );
const texts = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => node.props.children as unknown)
    .flat()
    .filter((child): child is string => typeof child === 'string');
const pressGoogle = async (renderer: ReactTestRenderer) => {
  const button = renderer.root.find(
    (node) =>
      (node.type as unknown) === 'Pressable' &&
      node.findAll((child) => child.props.children === 'Continue with Google').length > 0
  );
  await act(async () => (button.props as { onPress: () => void }).onPress());
};

const type = async (renderer: ReactTestRenderer, label: string, value: string) => {
  const [input] = byLabel(renderer, label);
  expect(input, label).toBeDefined();
  await act(async () =>
    (input!.props as { onChangeText: (v: string) => void }).onChangeText(value)
  );
};
const tickAgreement = async (renderer: ReactTestRenderer) => {
  const box = renderer.root.find(
    (node) => (node.props as { accessibilityRole?: string }).accessibilityRole === 'checkbox'
  );
  await act(async () => (box.props as { onPress: () => void }).onPress());
};
const at = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll(
      (node) => (node.props as { accessibilityRole?: string }).accessibilityRole === 'header'
    )
    .map((node) => String(node.props.children).replace('\n', ' '))[0];
const BIRTHDAY = 'Date of birth, day first';

const press = async (renderer: ReactTestRenderer, label: string) => {
  const [button] = byLabel(renderer, label);
  expect(button, label).toBeDefined();
  expect(button!.props.disabled, label).not.toBe(true);
  await act(async () => button!.props.onPress());
};

describe('Signing up by email, one question at a time', () => {
  /** To the birthday, the last thing before the account is made. */
  const toBirthday = async (renderer: ReactTestRenderer) => {
    await press(renderer, 'Use email');
    await type(renderer, 'Email address', 'maya@example.com');
    await type(renderer, 'Password', 'long-enough-password');
    await press(renderer, 'Continue');
    await type(renderer, 'Your name', 'Maya Rao');
    await press(renderer, 'Continue');
  };

  it('asks for a little on each screen, then makes the account', async () => {
    const register = vi.fn(async () => session);
    const updateProfile = vi.fn(async () => ({}));
    const savePrivacySettings = vi.fn(async () => ({}));
    const { renderer, onAuthenticated, state } = await render(
      { register, updateProfile, savePrivacySettings },
      google()
    );
    expect(at(renderer)).toBe('Save your runner');
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'TextInput')).toEqual([]);

    await toBirthday(renderer);
    expect(at(renderer)).toBe('When’s your birthday?');
    await type(renderer, BIRTHDAY, '010');
    expect(device.dismissKeyboard).not.toHaveBeenCalled();
    await type(renderer, BIRTHDAY, '01/01/1990');
    // The number pad has no Done key, so the last digit puts it away.
    expect(device.dismissKeyboard).toHaveBeenCalledOnce();
    await tickAgreement(renderer);
    await press(renderer, 'Create account');

    expect(register).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        email: 'maya@example.com',
        password: 'long-enough-password',
        dateOfBirth: '1990-01-01',
        username: 'maya_runs'
      })
    );
    expect(onAuthenticated).toHaveBeenCalledWith(session);
    expect(updateProfile).toHaveBeenCalledWith({ displayName: 'Maya Rao' });
    expect(at(renderer)).toBe('Who can see you?');
    // The account exists, so there is no way back into the form.
    expect(byLabel(renderer, 'Go back')).toHaveLength(0);
    expect(device.back).toBeUndefined();

    // Then straight in. The first run asks for location.
    await press(renderer, 'Continue');
    expect(savePrivacySettings).toHaveBeenCalledOnce();
    expect(state().step).toBe('complete');
  });

  it('checks each screen before moving on, and only that screen', async () => {
    const register = vi.fn();
    const { renderer } = await render({ register }, google());
    await press(renderer, 'Use email');
    expect(texts(renderer)).not.toContain('Add your email address.');
    await type(renderer, 'Password', 'short');
    await press(renderer, 'Continue');
    expect(at(renderer)).toBe('Your email');
    expect(texts(renderer)).toContain('Add your email address.');
    expect(texts(renderer)).toContain('Use at least 8 characters for your password.');

    await type(renderer, 'Email address', 'maya@example.com');
    await type(renderer, 'Password', 'long-enough-password');
    await press(renderer, 'Continue');
    expect(at(renderer)).toBe('What should we call you?');
    expect(texts(renderer).join(' ')).not.toMatch(/Enter your name|Pick a username/);
    await press(renderer, 'Continue');
    expect(texts(renderer)).toContain('Enter your name.');

    await type(renderer, 'Your name', 'Maya');
    await press(renderer, 'Continue');
    await press(renderer, 'Create account');
    expect(texts(renderer)).toContain('Enter a valid date of birth.');
    expect(texts(renderer)).toContain('Tick the box to agree to the terms.');
    await type(renderer, BIRTHDAY, '01/01/2015');
    await tickAgreement(renderer);
    await press(renderer, 'Create account');
    expect(texts(renderer)).toContain('You need to be 18 or older to use TURFR.');
    expect(register).not.toHaveBeenCalled();
  });

  it('goes back a screen at a time, keeping what was typed, with Android’s button too', async () => {
    const { renderer, state } = await render({}, google());
    await toBirthday(renderer);
    await press(renderer, 'Go back');
    expect(at(renderer)).toBe('What should we call you?');
    await act(async () => void device.back!());
    expect(at(renderer)).toBe('Your email');
    expect(byLabel(renderer, 'Email address')[0]!.props.value).toBe('maya@example.com');
    await press(renderer, 'Go back');
    expect(at(renderer)).toBe('Save your runner');
    await press(renderer, 'Go back');
    expect(state().step).toBe('welcome');
  });

  it('skips the choice where email is the only way to join', async () => {
    const { renderer, state } = await render({}, google(false), initialOnboardingState);
    await act(async () => welcome.props!.onGetStarted());
    expect(at(renderer)).toBe('Your email');
    expect(byLabel(renderer, 'Already have an account? Sign in')).not.toHaveLength(0);
    await press(renderer, 'Go back');
    expect(state().step).toBe('welcome');
  });

  it('suggests a username from the first name until the runner picks their own', async () => {
    const { renderer, state } = await render({}, google());
    await press(renderer, 'Use email');
    await type(renderer, 'Email address', 'maya@example.com');
    await type(renderer, 'Password', 'long-enough-password');
    await press(renderer, 'Continue');
    await type(renderer, 'Your name', 'Maya Rao');
    expect(state().username).toBe('maya_runs');
    expect(byLabel(renderer, 'Username')).toHaveLength(0);

    await press(renderer, 'Your username is maya_runs. Change it');
    await type(renderer, 'Username', 'raofast');
    await type(renderer, 'Your name', 'Maya R');
    expect(state().username).toBe('raofast');
  });

  it('offers another username when one is taken, before asking for a birthday', async () => {
    const checkUsername = vi.fn(async (username: string) => ({
      username,
      available: username !== 'maya_runs'
    }));
    const { renderer, state } = await render({ checkUsername }, google());
    await toBirthday(renderer);
    expect(at(renderer)).toBe('What should we call you?');
    expect(texts(renderer)).toContain('@maya_runs is taken. How about this one?');
    expect(byLabel(renderer, 'Username')[0]!.props.value).toBe(state().username);
    expect(state().username).toMatch(/^maya_runs\d{2,4}$/);

    await press(renderer, 'Continue');
    expect(checkUsername).toHaveBeenLastCalledWith(state().username);
    expect(at(renderer)).toBe('When’s your birthday?');
  });

  it('does not hold anyone up when the username check gets no answer', async () => {
    const offline = await render(
      { checkUsername: async () => Promise.reject(new Error('offline')) },
      google()
    );
    await toBirthday(offline.renderer);
    expect(at(offline.renderer)).toBe('When’s your birthday?');

    vi.useFakeTimers();
    const slow = await render({ checkUsername: () => new Promise(() => undefined) }, google());
    await toBirthday(slow.renderer);
    expect(byLabel(slow.renderer, 'Continue')[0]!.props.disabled).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    vi.useRealTimers();
    expect(at(slow.renderer)).toBe('When’s your birthday?');
  });

  it.each([
    {
      name: 'an address with an account',
      failure: new AuthFailure('account-exists', 409),
      screen: 'Your email'
    },
    {
      name: 'a username taken since the check',
      failure: new AuthFailure('username-taken', 409),
      screen: 'What should we call you?'
    }
  ])('returns to the screen that asked for $name', async ({ failure, screen }) => {
    const { renderer, state } = await render(
      { register: vi.fn().mockRejectedValue(failure) },
      google()
    );
    await toBirthday(renderer);
    await type(renderer, BIRTHDAY, '01/01/1990');
    await tickAgreement(renderer);
    await press(renderer, 'Create account');
    expect(at(renderer)).toBe(screen);
    if (screen === 'Your email') {
      expect(texts(renderer)).toContain(failure.message);
      await press(renderer, 'Sign in with this email');
      expect(state()).toMatchObject({ accountMode: 'login', email: 'maya@example.com' });
    } else expect(texts(renderer)).toContain('@maya_runs is taken. How about this one?');
  });

  it('keeps everything on the last screen when there is no connection', async () => {
    const { renderer } = await render(
      { register: vi.fn().mockRejectedValue(new Error('boom')) },
      google()
    );
    await toBirthday(renderer);
    await type(renderer, BIRTHDAY, '01/01/1990');
    await tickAgreement(renderer);
    await press(renderer, 'Create account');
    expect(at(renderer)).toBe('When’s your birthday?');
    expect(texts(renderer)).toContain("Couldn't create your account. Try again.");
  });
});

describe('Hiding start and finish on the location step', () => {
  const skip = async (renderer: ReactTestRenderer) => {
    const button = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Pressable' &&
        node.props.children?.props?.children === 'Continue without location'
    );
    await act(async () => button.props.onPress());
  };

  it('waits for confirmation after location is denied, and retries only the trim write', async () => {
    const savePrivacySettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({});
    const { renderer, state } = await render({ savePrivacySettings }, google(false), {
      ...initialOnboardingState,
      step: 'privacy',
      hideStartFinish: true
    });
    await press(renderer, 'Continue');
    expect(state().step).toBe('location-denied');
    await skip(renderer);
    expect(state().step).toBe('location-denied');
    expect(texts(renderer).join(' ')).toContain('couldn’t confirm');
    await press(renderer, 'Try again');
    expect(state().step).toBe('complete');
    expect(savePrivacySettings.mock.calls).toEqual([
      [{ trimStartFinish: true }],
      [{ trimStartFinish: true }]
    ]);
  });

  it.each([true, false])(
    'skipping location writes only an enabled choice (%s)',
    async (hideStartFinish) => {
      const savePrivacySettings = vi.fn().mockResolvedValue({});
      const { renderer, state } = await render({ savePrivacySettings }, google(false), {
        ...initialOnboardingState,
        step: 'privacy',
        accountMode: 'login',
        hideStartFinish
      });
      await skip(renderer);
      expect(state().step).toBe('complete');
      expect(savePrivacySettings.mock.calls).toEqual(
        hideStartFinish ? [[{ trimStartFinish: true }]] : []
      );
    }
  );
});

describe('Account forms', () => {
  it('opens a policy without opting in to the agreement', async () => {
    const { renderer, state } = await render(
      { legalPageUrl: (page: string) => `https://example.test/legal/${page}` },
      google(false)
    );
    await press(renderer, 'Use email');
    await type(renderer, 'Email address', 'maya@example.com');
    await type(renderer, 'Password', 'long-enough-password');
    await press(renderer, 'Continue');
    await type(renderer, 'Your name', 'Maya');
    await press(renderer, 'Continue');
    const [privacy] = byLabel(renderer, 'Privacy notice');
    expect(privacy!.props.accessibilityRole).toBe('link');
    expect(byLabel(renderer, 'Terms of use')[0]?.props.accessibilityRole).toBe('link');
    expect(byLabel(renderer, 'Community guidelines')[0]?.props.accessibilityRole).toBe('link');
    await act(async () => privacy!.props.onPress());
    expect(Linking.openURL).toHaveBeenCalledWith('https://example.test/legal/privacy');
    expect(state().acceptedLegal).toBe(false);
    expect(texts(renderer).join(' ')).not.toMatch(/check your age without storing/i);
  });

  it('shows login errors after submission without applying sign-up password rules', async () => {
    const login = vi.fn().mockRejectedValue(new AuthFailure('invalid-credentials', 401));
    const { renderer } = await render({ login }, google(false), {
      ...initialOnboardingState,
      step: 'account',
      accountMode: 'login',
      email: 'maya_runs',
      password: 'short'
    });
    expect(byLabel(renderer, 'Email or username').length).toBeGreaterThan(0);
    expect(texts(renderer).join(' ')).not.toMatch(/@username|at least 8|check your sign-in/i);
    await press(renderer, 'Sign in');
    expect(login).toHaveBeenCalledExactlyOnceWith({ username: 'maya_runs', password: 'short' });
    expect(texts(renderer)).toContain('Check your sign-in details and try again.');
  });

  it('shows the TURFR logo on the sign-in form', async () => {
    const { renderer } = await render({}, google(false), {
      ...initialOnboardingState,
      step: 'account',
      accountMode: 'login'
    });
    expect(renderer.root.findAllByType(TurfrMark)).toHaveLength(1);
    expect(texts(renderer)).toContain('TURFR');
  });

  it('stays hidden where Google sign-in is not available', async () => {
    const { renderer } = await render({}, google(false));
    expect(texts(renderer)).not.toContain('Continue with Google');
  });

  it('signs a known Google account straight in, to the location step', async () => {
    const googleSignIn = vi.fn(async () => ({ status: 'signed-in', session, created: false }));
    const { renderer, onAuthenticated, state } = await render({ googleSignIn }, google());
    await pressGoogle(renderer);

    expect(googleSignIn).toHaveBeenCalledWith({ idToken: 'google-token' });
    expect(onAuthenticated).toHaveBeenCalledWith(session);
    expect(state().step).toBe('privacy');
  });

  it('gives a new account the runner picked on the way in, and leaves an old one alone', async () => {
    for (const created of [true, false]) {
      const updateProfile = vi.fn(async () => ({}));
      const googleSignIn = vi.fn(async () => ({ status: 'signed-in', session, created }));
      const { renderer } = await render({ googleSignIn, updateProfile }, google(), {
        ...initialOnboardingState
      });
      await act(async () => welcome.props!.onChange({ step: 'loop', claimed: true, crew: 'coda' }));
      await act(async () => welcome.props!.onGetStarted());
      await pressGoogle(renderer);
      if (created)
        expect(updateProfile).toHaveBeenCalledWith({ cosmetic: { avatarKey: 'crew-coda' } });
      else expect(updateProfile).not.toHaveBeenCalled();
    }
  });

  it('asks a new Google account for its details, then creates it', async () => {
    const googleSignIn = vi
      .fn()
      .mockResolvedValueOnce({ status: 'needs-details' })
      .mockResolvedValueOnce({ status: 'signed-in', session, created: true });
    const updateProfile = vi.fn(async () => ({}));
    const { renderer, onAuthenticated, state } = await render(
      { googleSignIn, updateProfile },
      google()
    );
    await pressGoogle(renderer);

    // Google's name is filled in with a username from it, and there is no email screen.
    expect(at(renderer)).toBe('What should we call you?');
    expect(state()).toMatchObject({ name: 'Maya', username: 'maya_runs' });
    await press(renderer, 'Continue');
    await type(renderer, BIRTHDAY, '01/01/1990');
    await tickAgreement(renderer);
    await press(renderer, 'Create account');

    expect(googleSignIn).toHaveBeenLastCalledWith({
      idToken: 'google-token',
      dateOfBirth: '1990-01-01',
      username: 'maya_runs'
    });
    expect(onAuthenticated).toHaveBeenCalledWith(session);
    expect(updateProfile).toHaveBeenCalledWith({ displayName: 'Maya' });
    expect(state()).toMatchObject({ accountMode: 'register', step: 'social' });
  });

  it('backs out of a new Google account to where it was started', async () => {
    for (const [accountMode, title] of [
      ['register', 'Save your runner'],
      ['login', 'Sign in']
    ] as const) {
      const googleSignIn = vi.fn(async () => ({ status: 'needs-details' }));
      const { renderer, state } = await render({ googleSignIn }, google(), {
        ...initialOnboardingState,
        step: 'account',
        accountMode
      });
      await press(renderer, 'Continue with Google');
      expect(at(renderer)).toBe('What should we call you?');
      await press(renderer, 'Go back');
      expect(at(renderer)).toBe(title);
      expect(state().step).toBe('account');
    }
  });
});

describe('Sign in with Apple (ADR-0035)', () => {
  const proof = { identityToken: 'apple-token', nonce: 'nonce' };
  const apple = (name?: string): AppleTokenSource => ({
    available: () => true,
    requestCredential: async () => ({
      kind: 'token',
      credential: { ...proof, authorizationCode: 'code' },
      ...(name ? { name } : {})
    })
  });
  const pressApple = async (renderer: ReactTestRenderer) => {
    const [button] = byLabel(renderer, 'Continue with Apple');
    await act(async () => (button!.props as { onPress: () => void }).onPress());
  };
  /** From the name to the account, as someone new to TURFR. */
  const finish = async (renderer: ReactTestRenderer) => {
    await press(renderer, 'Continue');
    await type(renderer, BIRTHDAY, '01/01/1990');
    await tickAgreement(renderer);
    await press(renderer, 'Create account');
  };

  it('shows only where the phone and build offer it', async () => {
    const without = await render({}, google());
    expect(byLabel(without.renderer, 'Continue with Apple')).toHaveLength(0);
    const { renderer } = await render({}, google(false), undefined, apple());
    expect(byLabel(renderer, 'Continue with Apple')[0]).toBeDefined();
    expect(texts(renderer)).not.toContain('Continue with Google');
  });

  it('creates a new account with the grant, and never insists on a name', async () => {
    const appleSignIn = vi
      .fn()
      .mockResolvedValueOnce({ status: 'needs-details', grant: 'sealed' })
      .mockResolvedValueOnce({ status: 'signed-in', session, created: true });
    const updateProfile = vi.fn(async () => ({}));
    const { renderer, state } = await render(
      { appleSignIn, updateProfile },
      google(),
      undefined,
      apple()
    );
    await pressApple(renderer);
    expect(byLabel(renderer, 'Your name')[0]!.props.placeholder).toBe('Your name (optional)');
    // No name to suggest one from, so the username is asked for.
    await type(renderer, 'Username', 'maya_runs');
    await finish(renderer);

    // The spent code is not sent twice.
    expect(appleSignIn).toHaveBeenLastCalledWith({
      ...proof,
      grant: 'sealed',
      dateOfBirth: '1990-01-01',
      username: 'maya_runs'
    });
    expect(updateProfile).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ accountMode: 'register', step: 'social' });
  });

  it('fills in the name Apple shared, and starts over when the proof goes stale', async () => {
    const appleSignIn = vi
      .fn()
      .mockResolvedValueOnce({ status: 'needs-details', grant: 'sealed' })
      .mockRejectedValueOnce(new AuthFailure('invalid-credentials', 401));
    const { renderer, state } = await render(
      { appleSignIn },
      google(),
      undefined,
      apple('Maya Rao')
    );
    await pressApple(renderer);
    expect(state().name).toBe('Maya Rao');
    await finish(renderer);
    expect(texts(renderer)).toContain('Your Apple sign-in timed out. Continue with Apple again.');
    expect(byLabel(renderer, 'Continue with Apple')[0]).toBeDefined();
  });

  it('signs a known runner straight in', async () => {
    const appleSignIn = vi.fn(async () => ({ status: 'signed-in', session, created: false }));
    const { renderer, onAuthenticated, state } = await render(
      { appleSignIn },
      google(),
      undefined,
      apple()
    );
    await pressApple(renderer);
    expect(onAuthenticated).toHaveBeenCalledWith(session);
    expect(state().step).toBe('privacy');
  });
});
