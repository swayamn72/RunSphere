import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Image: native('Image'),
    Platform: { OS: 'android' },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { MapCredit, MapCreditCovered, CREDIT_OPEN_MS, resetMapCredit } =
  await import('./MapCredit.js');

const open = () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<MapCredit credit="Example Maps" bottom={8} />);
  });
  onTestFinished(() => {
    act(() => renderer.unmount());
  });
  return renderer;
};
const shown = (renderer: ReactTestRenderer) =>
  JSON.stringify(renderer.toJSON()).includes('"children":["Example Maps"]');

describe('the map credit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    act(resetMapCredit);
  });
  afterEach(() => void vi.useRealTimers());

  it('shows for five seconds, then on no map until the app starts again', () => {
    const first = open();
    act(() => void vi.advanceTimersByTime(CREDIT_OPEN_MS - 1));
    expect(shown(first)).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(first.toJSON()).toBeNull();
    expect(open().toJSON()).toBeNull();
  });

  it('starts again on the next map when the first closed too soon', () => {
    const first = open();
    act(() => void vi.advanceTimersByTime(CREDIT_OPEN_MS - 1));
    act(() => first.unmount());
    expect(shown(open())).toBe(true);
  });

  it('keeps the full interval for the visible map after a long tour', () => {
    const screen = (covered: boolean) => (
      <MapCreditCovered.Provider value={covered}>
        <MapCredit credit="Example Maps" bottom={8} />
      </MapCreditCovered.Provider>
    );
    let map!: ReactTestRenderer;
    act(() => {
      map = create(screen(true));
    });
    act(() => void vi.advanceTimersByTime(CREDIT_OPEN_MS * 2));
    expect(map.toJSON()).toBeNull();
    act(() => map.update(screen(false)));
    act(() => void vi.advanceTimersByTime(CREDIT_OPEN_MS - 1));
    expect(shown(map)).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(map.toJSON()).toBeNull();
    act(() => map.unmount());
  });

  it('goes with a tap', () => {
    const map = open();
    act(() => map.root.findByType('Pressable' as React.ElementType).props.onPress());
    expect(map.toJSON()).toBeNull();
  });
});
