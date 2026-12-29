import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let reduceMotion = false;
vi.mock('./Text', async () => {
  const React = await import('react');
  return {
    Text: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('Text', props, children as React.ReactNode)
  };
});
vi.mock('../theme/theme', () => ({ useAppTheme: () => ({ reduceMotion }) }));

const { CountUp } = await import('./CountUp.js');

const km = (value: number) => `${value.toFixed(2)} km`;
let renderer: ReactTestRenderer;
const render = async (value: number) => {
  await act(async () => {
    const element = <CountUp value={value} format={km} delayMs={200} durationMs={400} />;
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
};
const text = () => renderer.root.findByType('Text' as never);
const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await act(async () => renderer.unmount());
  renderer = undefined as never;
  vi.useRealTimers();
});

describe('CountUp', () => {
  it('counts to the exact value, stops, and tells screen readers the value all along', async () => {
    reduceMotion = false;
    await render(5.237);
    expect(text().props).toMatchObject({ children: '0.00 km', accessibilityLabel: '5.24 km' });
    await advance(400);
    const halfway = parseFloat(text().props.children as string);
    expect(halfway).toBeGreaterThan(0);
    expect(halfway).toBeLessThan(5.24);
    expect(text().props.accessibilityLabel).toBe('5.24 km');
    await advance(300);
    expect(text().props.children).toBe('5.24 km');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows a corrected value at once instead of counting again', async () => {
    reduceMotion = false;
    await render(5);
    await advance(800);
    await render(6);
    expect(text().props.children).toBe('6.00 km');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is simply the value with reduce motion on', async () => {
    reduceMotion = true;
    await render(5);
    expect(text().props.children).toBe('5.00 km');
    expect(vi.getTimerCount()).toBe(0);
  });
});
