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

const { RunnerAvatar } = await import('./RunnerIdentity.js');

const render = (avatarKey?: string) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<RunnerAvatar name="Maya Chen" avatarKey={avatarKey} />);
  });
  return {
    pictures: renderer.root.findAllByType('Image' as React.ElementType).length,
    text: JSON.stringify(renderer.toJSON())
  };
};

describe('a runner’s picture', () => {
  it('shows the mascot they picked', () => {
    expect(render('crew-zuri').pictures).toBe(1);
  });

  it('shows initials without a pick, or for a mascot this version doesn’t know', () => {
    for (const key of [undefined, 'default', 'crew-newer']) {
      const shown = render(key);
      expect(shown.pictures).toBe(0);
      expect(shown.text).toContain('MC');
    }
  });
});
