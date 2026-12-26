import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ glass: true }));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    StyleSheet: { create: <T,>(styles: T) => styles },
    View: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('View', props, children as React.ReactNode)
  };
});
vi.mock('expo-glass-effect', async () => {
  const React = await import('react');
  return {
    GlassView: (props: Record<string, unknown>) => React.createElement('GlassView', props),
    isLiquidGlassAvailable: () => device.glass
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());
// Metro picks the .ios file on an iPhone; Node has to be told.
vi.mock('../components/FloatingSurface', () => import('../components/FloatingSurface.ios.js'));

const { TabBarFrame, selectionShape } = await import('./TabBarFrame.ios');

let renderer: ReactTestRenderer;
const render = () => {
  act(() => {
    renderer = create(<TabBarFrame>tabs</TabBarFrame>);
  });
  return (type: string) => renderer.root.findAllByType(type as React.ElementType);
};
afterEach(() => act(() => renderer.unmount()));

describe('the iPhone bar', () => {
  it('floats on Liquid Glass that follows the app theme and ignores touches', () => {
    device.glass = true;
    const find = render();
    expect(find('GlassView')[0]?.props).toMatchObject({
      colorScheme: 'dark',
      pointerEvents: 'none'
    });
    expect(find('BlurView')).toHaveLength(0);
    expect(Object.assign({}, ...find('View')[0]!.props.style).bottom).toBeGreaterThan(24);
    expect(selectionShape).toBe('item');
  });

  it('uses the system’s frosted material before iOS 26', () => {
    device.glass = false;
    const find = render();
    expect(find('GlassView')).toHaveLength(0);
    expect(find('BlurView')[0]?.props.tint).toBe('systemChromeMaterialDark');
  });
});
