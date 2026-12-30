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
vi.mock('../components/TurfrMark', () => ({ TurfrMark: () => null }));
vi.mock('../components/Icon', () => ({ Icon: () => null }));
vi.mock('../components/primitives', () => ({ StepHeader: () => null }));
vi.mock('../components/ToggleSwitch', async () => {
  const React = await import('react');
  return { ToggleSwitch: (props: object) => React.createElement('Switch', props) };
});
vi.mock('../components/GoButton', async () => {
  const React = await import('react');
  return { GoButton: (props: object) => React.createElement('Go', props) };
});
vi.mock('./PreviewMap', async () => {
  const React = await import('react');
  return { PreviewMap: (props: object) => React.createElement('Map', props) };
});

const { OnboardingLocationStep } = await import('./OnboardingLocationStep.js');

const render = (over: Partial<React.ComponentProps<typeof OnboardingLocationStep>> = {}) => {
  const props = {
    step: 'Step 3 of 3',
    hideEnds: false,
    runsPrivate: false,
    locationOn: false,
    onHideEnds: vi.fn(),
    onBack: vi.fn(),
    onContinue: vi.fn(),
    onSkip: vi.fn(),
    ...over
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<OnboardingLocationStep {...props} />);
  });
  const type = (name: string) => renderer.root.findByType(name as unknown as React.ElementType);
  return { props, type, words: JSON.stringify(renderer.toJSON()) };
};

describe('sign-up location step', () => {
  it('keeps the wording simple', () => {
    expect(render().words).not.toMatch(/encrypt|GPS|precise|data/i);
  });

  it('shows the route as others see it, following the switch', () => {
    const { props, type } = render();
    expect(type('Map').props.route).toBe('whole');
    type('Switch').props.onValueChange(true);
    expect(props.onHideEnds).toHaveBeenCalledWith(true);
    expect(render({ hideEnds: true }).type('Map').props.route).toBe('trimmed');
  });

  it("doesn't claim others see runs that were kept private", () => {
    expect(render().words).toContain('What others see');
    expect(render({ runsPrivate: true }).words).toContain('What others would see');
  });

  it('offers a way on without location only while it is off', () => {
    expect(render().words).toContain('Continue without location');
    expect(render({ locationOn: true }).words).not.toContain('Continue without location');
  });
});
