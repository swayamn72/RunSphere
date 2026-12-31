import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
// Its own test covers the frame; here only what is in it.
vi.mock('./SignUpCard', async () => {
  const React = await import('react');
  return {
    SignUpCard: ({ children, action, note }: Record<string, React.ReactNode>) =>
      React.createElement(React.Fragment, null, children, action, note)
  };
});
vi.mock('../components/ToggleSwitch', async () => {
  const React = await import('react');
  return { ToggleSwitch: (props: object) => React.createElement('Switch', props) };
});
vi.mock('../components/GoButton', async () => {
  const React = await import('react');
  return {
    GoButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
      React.createElement('Pressable', { accessibilityLabel: label, onPress })
  };
});

const { OnboardingSocialStep } = await import('./OnboardingSocialStep.js');

const stubApi = () => ({ savePrivacySettings: vi.fn(async () => ({}) as never) });

const press = async (renderer: ReactTestRenderer, label: string) => {
  const node = renderer.root.find(
    (candidate) => (candidate.props as { accessibilityLabel?: string }).accessibilityLabel === label
  );
  await act(async () => (node.props as { onPress: () => void }).onPress());
};

const render = async (api: ReturnType<typeof stubApi>) => {
  const onDone = vi.fn();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<OnboardingSocialStep api={api} onDone={onDone} />);
  });
  return { renderer, onDone };
};

describe('sign-up Who can see you step (SI.4)', () => {
  it('starts on Everyone and saves a public, named profile', async () => {
    const api = stubApi();
    const { renderer, onDone } = await render(api);
    await press(renderer, 'Continue');
    expect(api.savePrivacySettings).toHaveBeenCalledWith({
      profileVisibility: 'everyone',
      runsVisibility: 'friends',
      searchable: true,
      nameOnGround: true,
      trimStartFinish: false
    });
    expect(onDone).toHaveBeenCalled();
  });

  it('asks who sees your runs, Friends first, and saves the choice (M9 9.27)', async () => {
    const api = stubApi();
    const { renderer } = await render(api);
    await press(renderer, 'Runs: Only me');
    await press(renderer, 'Continue');
    expect(api.savePrivacySettings).toHaveBeenCalledWith(
      expect.objectContaining({ profileVisibility: 'everyone', runsVisibility: 'only_me' })
    );
  });

  it('keeps a friends-only runner anonymous on Turf', async () => {
    const api = stubApi();
    const { renderer } = await render(api);
    await press(renderer, 'Profile: Friends');
    await press(renderer, 'Continue');
    expect(api.savePrivacySettings).toHaveBeenCalledWith({
      profileVisibility: 'friends',
      runsVisibility: 'friends',
      searchable: true,
      nameOnGround: false,
      trimStartFinish: false
    });
  });

  it('says who the runs reach, and never asks for a neighbourhood or home', async () => {
    const { renderer } = await render(stubApi());
    const words = () => JSON.stringify(renderer.toJSON());
    expect(words()).toContain('Friends can see your runs: day, distance, time, pace and route.');
    await press(renderer, 'Profile: Only me');
    expect(words()).toContain('Your profile is private, so only you see your runs.');
    expect(words()).not.toMatch(/neighbourhood|area|home/i);
  });

  it('saves hiding start and finish with the rest, off until switched on', async () => {
    const api = stubApi();
    const { renderer } = await render(api);
    const toggle = renderer.root.findByType('Switch' as unknown as React.ElementType);
    expect(toggle.props).toMatchObject({
      accessibilityLabel: 'Hide start and finish',
      value: false
    });
    await act(async () => toggle.props.onValueChange(true));
    await press(renderer, 'Continue');
    expect(api.savePrivacySettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ trimStartFinish: true })
    );
  });

  it('stays put when saving fails, then retries with the edited choices', async () => {
    const api = stubApi();
    api.savePrivacySettings.mockRejectedValueOnce(new Error('offline'));
    const { renderer, onDone } = await render(api);
    await press(renderer, 'Profile: Only me');
    await press(renderer, 'Continue');
    expect(onDone).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain("Couldn't save your choices. Try again.");

    await press(renderer, 'Runs: Only me');
    await press(renderer, 'Try again');
    expect(api.savePrivacySettings).toHaveBeenCalledTimes(2);
    expect(api.savePrivacySettings).toHaveBeenLastCalledWith({
      profileVisibility: 'only_me',
      runsVisibility: 'only_me',
      searchable: false,
      nameOnGround: false,
      trimStartFinish: false
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('ignores a second tap and changed choices while saving', async () => {
    const api = stubApi();
    let finishSave!: (value: never) => void;
    api.savePrivacySettings.mockReturnValueOnce(
      new Promise<never>((resolve) => {
        finishSave = resolve;
      })
    );
    const { renderer, onDone } = await render(api);
    await press(renderer, 'Continue');
    await press(renderer, 'Saving…');
    await press(renderer, 'Profile: Only me');
    expect(api.savePrivacySettings).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();

    await act(async () => finishSave({} as never));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(api.savePrivacySettings).toHaveBeenCalledWith(
      expect.objectContaining({ profileVisibility: 'everyone' })
    );
  });
});
