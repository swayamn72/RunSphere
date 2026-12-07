import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { chooseProfilePhoto } from '../profile-photo';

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
    Switch: native('Switch')
  };
});
vi.mock('expo-location', () => ({ requestForegroundPermissionsAsync: vi.fn() }));
vi.mock('../profile-photo', () => ({ chooseProfilePhoto: vi.fn() }));
vi.mock('../components/ProfilePhoto', () => ({ ProfilePhoto: () => null }));
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../theme/theme', () => ({
  useAppTheme: () => ({ tokens: { brand: { lime: '#C9F44A' } } })
}));
vi.mock('../components/TurfrMark', () => ({ TurfrMark: () => null }));
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    StepHeader: () => null,
    PrimaryButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
      React.createElement('Pressable', { accessibilityLabel: label, onPress })
  };
});

const { OnboardingSocialStep } = await import('./OnboardingSocialStep.js');

const press = async (renderer: ReactTestRenderer, label: string) => {
  const [node] = renderer.root.findAll(
    (candidate) => (candidate.props as { accessibilityLabel?: string }).accessibilityLabel === label
  );
  await act(async () => (node!.props as { onPress: () => void }).onPress());
};

const render = async (skipPhoto = true) => {
  const savePrivacySettings = vi.fn(async () => ({}) as never);
  const updateProfile = vi.fn(async () => ({}) as never);
  const onDone = vi.fn();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <OnboardingSocialStep api={{ savePrivacySettings, updateProfile }} onDone={onDone} />
    );
  });
  if (skipPhoto) await press(renderer, 'Skip for now');
  return { renderer, onDone, savePrivacySettings, updateProfile };
};

describe('onboarding permissions and privacy', () => {
  it('uploads the chosen photo only after saving the profile audience', async () => {
    vi.mocked(chooseProfilePhoto).mockResolvedValueOnce('jpeg');
    const { renderer, savePrivacySettings, updateProfile } = await render(false);
    await press(renderer, 'Choose photo');
    await press(renderer, 'Continue');
    await press(renderer, 'Continue');
    await press(renderer, 'Only me');
    await press(renderer, 'Continue');
    expect(updateProfile).not.toHaveBeenCalled();
    await press(renderer, 'Continue to TURFR');
    expect(savePrivacySettings).toHaveBeenCalledWith(
      expect.objectContaining({ profileVisibility: 'only_me' })
    );
    expect(updateProfile).toHaveBeenCalledWith({ photo: 'jpeg' });
    expect(updateProfile.mock.invocationCallOrder[0]).toBeGreaterThan(
      savePrivacySettings.mock.invocationCallOrder[0]!
    );
  });

  it('lets permissions be skipped and saves the default audiences together', async () => {
    const { renderer, onDone, savePrivacySettings } = await render();
    await press(renderer, 'Continue');
    await press(renderer, 'Continue');
    expect(savePrivacySettings).not.toHaveBeenCalled();
    await press(renderer, 'Continue to TURFR');
    expect(savePrivacySettings).toHaveBeenCalledWith({
      profileVisibility: 'everyone',
      runsVisibility: 'friends',
      searchable: true,
      nameOnGround: true,
      trimStartFinish: false
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('saves separate audiences and keeps the runner on the final page if saving fails', async () => {
    const { renderer, onDone, savePrivacySettings } = await render();
    savePrivacySettings.mockRejectedValueOnce(new Error('offline'));
    await press(renderer, 'Continue');
    await press(renderer, 'Friends');
    await press(renderer, 'Continue');
    await press(renderer, 'Only me');
    await press(renderer, 'Continue to TURFR');
    expect(onDone).not.toHaveBeenCalled();
    await press(renderer, 'Continue to TURFR');
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(savePrivacySettings).toHaveBeenLastCalledWith({
      profileVisibility: 'friends',
      runsVisibility: 'only_me',
      searchable: true,
      nameOnGround: false,
      trimStartFinish: false
    });
  });
});
