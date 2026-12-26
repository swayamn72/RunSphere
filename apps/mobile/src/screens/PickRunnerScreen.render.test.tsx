import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import type { Profile } from '@runsphere/contracts';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileApiClient } from '../api-client';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Image: native('Image'),
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    TextInput: native('TextInput'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { PickRunnerScreen } = await import('./PickRunnerScreen.js');

const updateProfile = vi.fn();
const onSaved = vi.fn();
const answer = (avatarKey: string) => ({ cosmetic: { avatarKey } }) as Profile;

const render = (avatarKey?: string) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <PickRunnerScreen
        api={{ updateProfile } as unknown as MobileApiClient}
        avatarKey={avatarKey}
        initials="MC"
        onBack={() => undefined}
        onSaved={onSaved}
      />
    );
  });
  const button = (match: (props: Record<string, unknown>) => boolean) =>
    renderer.root.findAll(
      (node) => (node.type as unknown) === 'Pressable' && match(node.props)
    )[0]!;
  return {
    renderer,
    tile: (name: string) => button((props) => props.accessibilityLabel === name),
    initials: () =>
      button((props) => props.accessibilityRole === 'radio' && !props.accessibilityLabel),
    save: () => button((props) => props.accessibilityLabel === 'Save your picture')
  };
};
const press = async (node: { props: Record<string, unknown> }) =>
  act(async () => (node.props.onPress as () => void)());

beforeEach(() => vi.clearAllMocks());

describe('Pick your runner', () => {
  it('starts on the saved mascot with nothing to save', () => {
    const { tile, save } = render('crew-bram');
    expect(tile('Bram').props.accessibilityState).toMatchObject({ checked: true });
    expect(tile('Rho').props.accessibilityState).toMatchObject({ checked: false });
    expect(save().props.disabled).toBe(true);
  });

  it('saves the picked mascot and hands the profile back', async () => {
    updateProfile.mockResolvedValue(answer('crew-coda'));
    const { tile, save } = render('default');
    await press(tile('Coda'));
    expect(tile('Coda').props.accessibilityState).toMatchObject({ checked: true });
    await press(save());
    expect(updateProfile).toHaveBeenCalledWith({ cosmetic: { avatarKey: 'crew-coda' } });
    expect(onSaved).toHaveBeenCalledWith(answer('crew-coda'));
  });

  it('goes back to initials', async () => {
    updateProfile.mockResolvedValue(answer('default'));
    const { initials, save } = render('crew-rho');
    await press(initials());
    await press(save());
    expect(updateProfile).toHaveBeenCalledWith({ cosmetic: { avatarKey: 'default' } });
  });

  it('says so when saving fails and keeps the pick', async () => {
    updateProfile.mockRejectedValue(new Error('boom'));
    const { renderer, tile, save } = render('default');
    await press(tile('Kavi'));
    await press(save());
    expect(JSON.stringify(renderer.toJSON())).toContain('Couldn’t save your picture. Try again.');
    expect(tile('Kavi').props.accessibilityState).toMatchObject({ checked: true });
    expect(save().props.disabled).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });
});
