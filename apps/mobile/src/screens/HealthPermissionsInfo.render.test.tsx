import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { isHealthPermissionsLink } from './health-permissions-model';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { View: native('View'), Linking: { openURL: vi.fn(async () => undefined) } };
});
vi.mock('../components/Text', async () => {
  const React = await import('react');
  return {
    Text: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Text', props, children as React.ReactNode)
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../components/primitives', async () => {
  const React = await import('react');
  return {
    Setting: (props: Record<string, unknown>) => React.createElement('Setting', props),
    PrimaryButton: (props: Record<string, unknown>) => React.createElement('Primary', props)
  };
});

const { HealthPermissionsInfo } = await import('./HealthPermissionsInfo.js');

const mount = async (props: Parameters<typeof HealthPermissionsInfo>[0]) => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<HealthPermissionsInfo {...props} />);
  });
  return renderer;
};

const texts = (renderer: ReactTestRenderer) =>
  renderer.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''));

describe('why TURFR asks for Health Connect (ADR-0020 4d)', () => {
  it('knows Health Connect’s link and no other', () => {
    expect(isHealthPermissionsLink('runsphere://health-permissions')).toBe(true);
    expect(isHealthPermissionsLink('runsphere://health-permissions/')).toBe(true);
    expect(isHealthPermissionsLink('runsphere://wearables/polar?state=s')).toBe(false);
    expect(isHealthPermissionsLink(null)).toBe(false);
  });

  it('says what it reads and links the privacy notice', async () => {
    const openUrl = vi.fn(async () => undefined);
    const onClose = vi.fn();
    const renderer = await mount({
      privacyUrl: 'https://api.example/privacy',
      onClose,
      openUrl
    });
    expect(texts(renderer)).toContain('Why TURFR asks for Health Connect');
    expect(
      texts(renderer).some((line) => line.includes('your watch runs, routes and heart rate'))
    ).toBe(true);
    const link = renderer.root.find(
      (node) =>
        (node.type as unknown) === 'Setting' && node.props.label === 'Read the privacy notice'
    );
    await act(async () => {
      (link.props.onPress as () => void)();
    });
    expect(openUrl).toHaveBeenCalledWith('https://api.example/privacy');
    const done = renderer.root.find(
      (node) => (node.type as unknown) === 'Primary' && node.props.label === 'Done'
    );
    (done.props.onPress as () => void)();
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves out the link when the build doesn’t know the address', async () => {
    const renderer = await mount({ privacyUrl: undefined, onClose: () => undefined });
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'Setting')).toHaveLength(0);
  });
});
