import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { crewCharacters } from '../crew';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return { Image: native('Image'), View: native('View') };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { CrewMascot, CrewAvatar } = await import('./CrewMascot.js');
const { MovingMascot } = await import('./MovingMascot.js');

const render = (element: React.ReactElement) => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  return renderer.root;
};

describe('crew mascots', () => {
  it('draws every member, and only a meaningful one is read out', () => {
    for (const character of crewCharacters) {
      const image = render(
        <CrewMascot character={character} accessibility={{ mode: 'decorative' }} />
      ).findByType('Image' as React.ElementType);
      expect(image.props.source, character).toBeTruthy();
      expect(image.props.accessible).toBe(false);
    }
    const label = 'Mira is scouting the next checkpoint.';
    const image = render(
      <CrewMascot character="mira" accessibility={{ mode: 'meaningful', label }} />
    ).findByType('Image' as React.ElementType);
    expect(image.props).toMatchObject({ accessible: true, accessibilityLabel: label });
  });

  it('keeps the face inside the circle for every member', () => {
    for (const character of crewCharacters) {
      const { style } = render(<CrewAvatar character={character} size={40} />).findByType(
        'Image' as React.ElementType
      ).props;
      expect(style.left, character).toBeLessThanOrEqual(0);
      expect(style.left + style.width, character).toBeGreaterThanOrEqual(40);
      expect(style.top, character).toBeLessThanOrEqual(0);
      expect(style.top + style.height, character).toBeGreaterThanOrEqual(40);
    }
  });

  it('stands still with reduce motion, hidden from screen readers', () => {
    const view = render(<MovingMascot character="rho" size={48} mood="wave" />).findByType(
      'Animated.View' as React.ElementType
    );
    expect(view.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(view.props.style[1].transform).toEqual([
      { translateY: -0 },
      { rotate: '0deg' },
      { scaleX: 1 },
      { scaleY: 1 }
    ]);
  });
});
