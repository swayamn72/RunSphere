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
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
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
vi.mock('../components/SeatedRho', () => ({ legsOver: () => 0, SeatedRho: () => null }));
vi.mock('./AccountRecoveryScreen', () => ({ AccountRecoveryScreen: () => null }));
// Keep the real steps and reducer so Back remounts the same choices as in the app.
vi.mock('./VisibilityPreview', () => ({ VisibilityPreview: () => null }));
vi.mock('./PreviewMap', () => ({ PreviewMap: () => null }));
vi.mock('../components/ToggleSwitch', () => ({ ToggleSwitch: () => null }));
vi.mock('../components/GoButton', async () => {
  const React = await import('react');
  return {
    GoButton: ({
      label,
      onPress,
      disabled = false
    }: {
      label: string;
      onPress: () => void;
      disabled?: boolean;
    }) => React.createElement('Pressable', { accessibilityLabel: label, onPress, disabled })
  };
});

const { Onboarding } = await import('./OnboardingScreen.js');
const { TurfrMark } = await import('../components/TurfrMark.js');
const { initialOnboardingState, onboardingReducer } = await import('../onboarding.js');

/**
 * ADR-0018 on the sign-up screen: the Google button shows only where Google
 * sign-in is available, a known account signs straight in, and a new one is
 * asked for the sign-up details before the token is sent again.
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
  const stubApi = { legalPageUrl: () => undefined, ...api } as never;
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

const submitAccount = async (renderer: ReactTestRenderer, label: string) => {
  const [button] = byLabel(renderer, label);
  expect(button!.props.disabled).toBe(false);
  await act(async () => button!.props.onPress());
};

describe('Who can see you, through Back from the location step', () => {
  const atSocial: OnboardingState = {
    ...initialOnboardingState,
    step: 'social',
    name: 'Maya',
    username: 'maya_runs'
  };
  const press = async (renderer: ReactTestRenderer, label: string) => {
    const [button] = byLabel(renderer, label);
    expect(button, label).toBeDefined();
    await act(async () => button!.props.onPress());
  };
  const radiosIn = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
      (node) => (node.type as unknown) === 'Pressable' && node.props.accessibilityRole === 'radio'
    );
  const checked = (renderer: ReactTestRenderer) =>
    radiosIn(renderer)
      .filter((radio) => radio.props.accessibilityState.checked === true)
      .map((radio) => radio.props.accessibilityLabel as string);

  it.each([
    {
      name: 'Only me for both',
      picks: ['Profile: Only me', 'Runs: Only me'],
      payload: {
        profileVisibility: 'only_me',
        runsVisibility: 'only_me',
        searchable: false,
        nameOnGround: false
      },
      routeLabel: 'What others would see'
    },
    {
      // The profile caps the runs at friends; the runs choice itself must survive.
      name: 'a Friends profile with Everyone runs',
      picks: ['Profile: Friends', 'Runs: Everyone'],
      payload: {
        profileVisibility: 'friends',
        runsVisibility: 'everyone',
        searchable: true,
        nameOnGround: false
      },
      routeLabel: 'What others see'
    }
  ])('keeps $name', async ({ picks, payload, routeLabel }) => {
    const savePrivacySettings = vi.fn(async () => ({}));
    const { renderer, state } = await render({ savePrivacySettings }, google(false), atSocial);
    expect(checked(renderer)).toEqual(['Profile: Everyone', 'Runs: Friends']);
    for (const pick of picks) await press(renderer, pick);

    await press(renderer, 'Continue');
    expect(state().step).toBe('privacy');
    expect(texts(renderer)).toContain(routeLabel);

    await press(renderer, 'Go back');
    expect(state().step).toBe('social');
    expect(checked(renderer)).toEqual(picks);

    await press(renderer, 'Continue');
    expect(state().step).toBe('privacy');
    expect(texts(renderer)).toContain(routeLabel);
    expect(savePrivacySettings.mock.calls).toEqual([[payload], [payload]]);
  });

  it('ignores additional taps while the privacy save is pending', async () => {
    let finishSave!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const savePrivacySettings = vi.fn(() => pending);
    const { renderer, state } = await render({ savePrivacySettings }, google(false), atSocial);
    const radios = () => radiosIn(renderer);
    expect(radios()).toHaveLength(6);
    expect(radios().some((radio) => radio.props.disabled)).toBe(false);

    const [button] = byLabel(renderer, 'Continue');
    const [changeProfile] = byLabel(renderer, 'Profile: Only me');
    // More taps can arrive before the disabled controls are drawn.
    await act(async () => {
      button!.props.onPress();
      changeProfile!.props.onPress();
      button!.props.onPress();
    });
    expect(savePrivacySettings).toHaveBeenCalledTimes(1);
    expect(checked(renderer)).toEqual(['Profile: Everyone', 'Runs: Friends']);
    expect(state().step).toBe('social');
    expect(byLabel(renderer, 'Saving…')[0]!.props.disabled).toBe(true);
    for (const radio of radios()) {
      expect(radio.props.disabled).toBe(true);
      expect(radio.props.accessibilityState.disabled).toBe(true);
    }

    await act(async () => finishSave());
    expect(state().step).toBe('privacy');
    await press(renderer, 'Go back');
    expect(radios().some((radio) => radio.props.disabled)).toBe(false);
    expect(byLabel(renderer, 'Continue')[0]!.props.disabled).toBe(false);
  });
});

describe('Hiding start and finish on the last step', () => {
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
    await submitAccount(renderer, 'Continue');
    expect(state().step).toBe('location-denied');
    await skip(renderer);
    expect(state().step).toBe('location-denied');
    expect(texts(renderer).join(' ')).toContain('couldn’t confirm');
    await submitAccount(renderer, 'Try again');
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
    await submitAccount(renderer, 'Sign in');
    expect(login).toHaveBeenCalledExactlyOnceWith({ username: 'maya_runs', password: 'short' });
    expect(texts(renderer)).toContain('Check your sign-in details and try again.');
  });

  it('shows sign-up requirements only after trying to create an account', async () => {
    const register = vi.fn();
    const { renderer } = await render({ register }, google(false), {
      ...initialOnboardingState,
      step: 'account',
      username: '1bad',
      password: 'short'
    });
    expect(texts(renderer).join(' ')).not.toMatch(/display name\.|3–20|at least 8/i);
    await submitAccount(renderer, 'Create account');
    expect(register).not.toHaveBeenCalled();
    expect(texts(renderer)).toContain('Enter your display name.');
    expect(texts(renderer).join(' ')).toMatch(/3–20/);
    expect(texts(renderer)).toContain('Use at least 8 characters for your password.');
  });

  it.each(['login', 'register'] as const)(
    'shows the TURFR logo on the %s form',
    async (accountMode) => {
      const { renderer } = await render({}, google(false), {
        ...initialOnboardingState,
        step: 'account',
        accountMode
      });
      expect(renderer.root.findAllByType(TurfrMark)).toHaveLength(1);
      expect(texts(renderer)).toContain('TURFR');
    }
  );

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
      await act(async () => welcome.props!.onChange({ step: 'claimed', crew: 'coda' }));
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

    expect(texts(renderer)).toContain('Finish your account');
    // Google's name fills the display name; the password field is gone.
    expect(state().name).toBe('Maya');
    expect(byLabel(renderer, 'Password')).toHaveLength(0);

    const type = async (label: string, value: string) => {
      const [input] = byLabel(renderer, label);
      await act(async () =>
        (input!.props as { onChangeText: (v: string) => void }).onChangeText(value)
      );
    };
    await type('Username', 'maya_runs');
    await type('Day of birth', '01');
    await type('Month of birth', '01');
    await type('Year of birth', '1990');
    const checkbox = renderer.root.find(
      (node) => (node.props as { accessibilityRole?: string }).accessibilityRole === 'checkbox'
    );
    await act(async () => (checkbox.props as { onPress: () => void }).onPress());
    const [create] = byLabel(renderer, 'Create account');
    await act(async () => (create!.props as { onPress: () => void }).onPress());

    expect(googleSignIn).toHaveBeenLastCalledWith({
      idToken: 'google-token',
      dateOfBirth: '1990-01-01',
      username: 'maya_runs'
    });
    expect(onAuthenticated).toHaveBeenCalledWith(session);
    expect(updateProfile).toHaveBeenCalledWith({ displayName: 'Maya' });
    expect(state()).toMatchObject({ accountMode: 'register', step: 'social' });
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
  const fill = async (renderer: ReactTestRenderer) => {
    for (const [label, value] of [
      ['Username', 'maya_runs'],
      ['Day of birth', '01'],
      ['Month of birth', '01'],
      ['Year of birth', '1990']
    ] as const) {
      const [input] = byLabel(renderer, label);
      await act(async () =>
        (input!.props as { onChangeText: (v: string) => void }).onChangeText(value)
      );
    }
    const checkbox = renderer.root.find(
      (node) => (node.props as { accessibilityRole?: string }).accessibilityRole === 'checkbox'
    );
    await act(async () => (checkbox.props as { onPress: () => void }).onPress());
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
    expect(texts(renderer)).toContain('Display name (optional)');
    await fill(renderer);
    await submitAccount(renderer, 'Create account');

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
    await fill(renderer);
    await submitAccount(renderer, 'Create account');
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
