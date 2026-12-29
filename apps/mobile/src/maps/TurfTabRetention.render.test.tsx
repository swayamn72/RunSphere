import React, { useEffect } from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = () => void;
const appState = vi.hoisted(() => ({
  listeners: new Map<string, Set<() => void>>(),
  removes: [] as Array<ReturnType<typeof vi.fn>>
}));
const memory = vi.hoisted(() => ({ total: null as number | null }));

vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (type: string, listener: Listener) => {
      const set = appState.listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      appState.listeners.set(type, set);
      const remove = vi.fn(() => set.delete(listener));
      appState.removes.push(remove);
      return { remove };
    }
  }
}));
vi.mock('expo-device', () => ({
  get totalMemory() {
    return memory.total;
  }
}));

const { TurfTabRetention } = await import('./TurfTabRetention.js');

const GIB = 1024 ** 3;
let mounts = 0;
let unmounts = 0;

function Probe({ label }: { label: string }) {
  useEffect(() => {
    mounts += 1;
    return () => {
      unmounts += 1;
    };
  }, []);
  return React.createElement('Probe', { label });
}

function tree(visible: boolean, label = 'map') {
  return (
    <TurfTabRetention visible={visible}>
      <Probe label={label} />
    </TurfTabRetention>
  );
}

function memoryListeners() {
  return appState.listeners.get('memoryWarning')?.size ?? 0;
}

function probeMounted(renderer: ReactTestRenderer) {
  return renderer.root.findAll((node) => (node.type as unknown) === 'Probe').length === 1;
}

let renderer: ReactTestRenderer;

function render(element: React.ReactElement) {
  act(() => {
    renderer = create(element);
  });
}

function update(element: React.ReactElement) {
  act(() => renderer.update(element));
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  mounts = 0;
  unmounts = 0;
  memory.total = 3 * GIB;
  appState.listeners.clear();
  appState.removes.length = 0;
});

afterEach(() => {
  act(() => renderer?.unmount());
  vi.useRealTimers();
});

describe('Turf tab retention', () => {
  it('mounts nothing and starts no timer before the first visit', () => {
    render(tree(false));
    expect(probeMounted(renderer)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(memoryListeners()).toBe(0);
    advance(200_000);
    expect(mounts).toBe(0);
  });

  it('keeps the map while visible without a timer or memory listener', () => {
    render(tree(true));
    expect(probeMounted(renderer)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(memoryListeners()).toBe(0);
  });

  it('releases a hidden map once the hold runs out', () => {
    render(tree(false));
    update(tree(true));
    update(tree(false));
    expect(vi.getTimerCount()).toBe(1);
    advance(14_999);
    expect(probeMounted(renderer)).toBe(true);
    expect(unmounts).toBe(0);
    advance(1);
    expect(probeMounted(renderer)).toBe(false);
    expect(unmounts).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(memoryListeners()).toBe(0);
  });

  it('cancels the release when the runner comes back in time', () => {
    render(tree(true));
    update(tree(false));
    advance(10_000);
    update(tree(true));
    expect(vi.getTimerCount()).toBe(0);
    expect(memoryListeners()).toBe(0);
    advance(60_000);
    expect(probeMounted(renderer)).toBe(true);
    expect(mounts).toBe(1);

    // Leaving again starts a full hold, not the remainder of the old one.
    update(tree(false));
    advance(14_999);
    expect(probeMounted(renderer)).toBe(true);
    advance(1);
    expect(probeMounted(renderer)).toBe(false);
  });

  it('does not restart the hold on unrelated rerenders', () => {
    render(tree(true));
    update(tree(false, 'a'));
    advance(10_000);
    update(tree(false, 'b'));
    update(tree(false, 'c'));
    advance(5_000);
    expect(probeMounted(renderer)).toBe(false);
    expect(mounts).toBe(1);
    expect(unmounts).toBe(1);
  });

  it('releases at once on a memory warning while hidden', () => {
    render(tree(true));
    update(tree(false));
    expect(memoryListeners()).toBe(1);
    act(() => {
      for (const listener of [...(appState.listeners.get('memoryWarning') ?? [])]) listener();
    });
    expect(probeMounted(renderer)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(memoryListeners()).toBe(0);
  });

  it('clears its timer and listener when App unmounts it while hidden', () => {
    render(tree(true));
    update(tree(false));
    expect(vi.getTimerCount()).toBe(1);
    act(() => renderer.unmount());
    expect(unmounts).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(memoryListeners()).toBe(0);
    expect(appState.removes.every((remove) => remove.mock.calls.length === 1)).toBe(true);
  });

  it('mounts a fresh map when the runner returns after a release', () => {
    render(tree(true));
    update(tree(false));
    advance(15_000);
    update(tree(true));
    expect(probeMounted(renderer)).toBe(true);
    expect(mounts).toBe(2);
    expect(unmounts).toBe(1);
  });
});
