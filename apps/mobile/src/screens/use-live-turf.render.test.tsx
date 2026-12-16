import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  TerritoryClaim,
  TerritoryClaimBounds,
  TerritoryClaimMapResponse
} from '@runsphere/contracts';

const appState = vi.hoisted(() => ({
  currentState: 'active' as string,
  listeners: new Set<(state: string) => void>()
}));

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_type: string, listener: (state: string) => void) => {
      appState.listeners.add(listener);
      return { remove: () => appState.listeners.delete(listener) };
    }
  }
}));

const { useLiveTurf, liveTurfBox, LIVE_TURF_COALESCE_MS } = await import('./use-live-turf.js');

// Synthetic, arbitrary points: nowhere anybody runs.
const view = (west: number, south: number, span = 0.004): TerritoryClaimBounds => ({
  west,
  south,
  east: west + span,
  north: south + span
});
const STREET = 16;

const claim = (id: string): TerritoryClaim => ({
  id,
  owner: { id: `owner-${id}`, displayName: 'Runner', avatarKey: 'orbit-01', isSelf: false },
  boundary: [
    [10.101, 20.401],
    [10.102, 20.401],
    [10.102, 20.402]
  ],
  centroid: [10.1017, 20.4013],
  areaSqm: 1000,
  distanceMetres: 900,
  durationSeconds: 300,
  speedMps: 3,
  seasonMonth: '2026-12',
  captureCount: 1,
  status: 'owned',
  claimedAt: '2026-12-01T00:00:00.000Z'
});

const response = (claims: TerritoryClaim[], truncated = false): TerritoryClaimMapResponse => ({
  claims,
  truncated,
  mapNote: 'note'
});

type Hook = ReturnType<typeof useLiveTurf>;
let latest: Hook;
function Probe(props: {
  api: Parameters<typeof useLiveTurf>[0];
  enabled: boolean;
  identity: string;
}) {
  latest = useLiveTurf(props.api, props.enabled, props.identity);
  return null;
}

let renderer: ReactTestRenderer;
let getTerritoryClaims: ReturnType<typeof vi.fn>;
const api = (withApi: boolean) =>
  withApi
    ? ({ getTerritoryClaims } as unknown as NonNullable<Parameters<typeof useLiveTurf>[0]>)
    : undefined;

function render(enabled = true, identity = 'runner-a') {
  act(() => {
    renderer = create(<Probe api={api(true)} enabled={enabled} identity={identity} />);
  });
}
function update(enabled: boolean, identity = 'runner-a', withApi = true) {
  act(() => renderer.update(<Probe api={api(withApi)} enabled={enabled} identity={identity} />));
}
function settle(bounds: TerritoryClaimBounds, zoom = STREET) {
  act(() => latest.onViewport(bounds, zoom));
}
async function flush(ms = LIVE_TURF_COALESCE_MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
function deferred() {
  let resolve!: (value: TerritoryClaimMapResponse) => void;
  const promise = new Promise<TerritoryClaimMapResponse>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  appState.currentState = 'active';
  appState.listeners.clear();
  getTerritoryClaims = vi.fn(async () => response([claim('a')]));
});
afterEach(() => {
  act(() => renderer?.unmount());
  vi.useRealTimers();
});

describe('liveTurfBox', () => {
  it('pads and snaps outwards to the 0.01° grid', () => {
    const bounds = view(10.1234, 20.4567);
    const box = liveTurfBox(bounds)!;
    for (const edge of Object.values(box)) expect(Math.round(edge * 100) / 100).toBe(edge);
    expect(box).toEqual({ west: 10.11, south: 20.44, east: 10.14, north: 20.48 });
  });

  it('refuses bounds that are not a plain box', () => {
    expect(liveTurfBox({ west: 179.9, south: 1, east: -179.9, north: 1.1 })).toBeUndefined();
    expect(liveTurfBox({ west: Number.NaN, south: 1, east: 2, north: 2 })).toBeUndefined();
    expect(liveTurfBox({ west: 1, south: -91, east: 2, north: 2 })).toBeUndefined();
  });
});

describe('useLiveTurf', () => {
  it('asks once for a coarse box, without cell rings, and shows the answer', async () => {
    render();
    settle(view(10.1234, 20.4567));
    expect(getTerritoryClaims).not.toHaveBeenCalled();
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
    expect(getTerritoryClaims).toHaveBeenCalledWith(liveTurfBox(view(10.1234, 20.4567)), false);
    expect(latest.status).toBe('ready');
    expect(latest.claims.map(({ id }) => id)).toEqual(['a']);
  });

  it('coalesces a burst of settles into one request without starving', async () => {
    render();
    for (let step = 0; step < 10; step += 1) {
      settle(view(10.1234 + step * 0.0001, 20.4567));
      await flush(100);
    }
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
  });

  it('does not ask again for a short move across a grid line', async () => {
    render();
    settle(view(10.1281, 20.4581));
    await flush();
    settle(view(10.1301, 20.4601));
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
  });

  it('asks again once the view leaves the box', async () => {
    render();
    settle(view(10.1234, 20.4567));
    await flush();
    settle(view(10.2234, 20.4567));
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
  });

  it('refreshes a long run on the next camera update without polling a still map', async () => {
    render();
    settle(view(10.1, 20.4));
    await flush();
    await flush(61_000);
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
    settle(view(10.1, 20.4));
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
  });

  it('asks for no polygons at regional scale or over a wide view', async () => {
    render();
    settle(view(10.1, 20.4), 9);
    await flush();
    expect(latest.status).toBe('zoom-out');
    settle(view(10.1, 20.4, 1.8), STREET);
    await flush();
    expect(latest.status).toBe('zoom-out');
    expect(getTerritoryClaims).not.toHaveBeenCalled();
  });

  it('ignores bounds it cannot ask for', async () => {
    render();
    settle({ west: 179.99, south: 20.4, east: -179.99, north: 20.41 });
    settle({ west: Number.NaN, south: 20.4, east: 10.1, north: 20.41 });
    await flush();
    expect(getTerritoryClaims).not.toHaveBeenCalled();
    expect(latest.status).toBe('idle');
  });

  it('asks nothing while off, without an api, or in the background', async () => {
    render(false);
    settle(view(10.1234, 20.4567));
    await flush();
    update(true, 'runner-a', false);
    settle(view(10.1234, 20.4567));
    await flush();
    expect(getTerritoryClaims).not.toHaveBeenCalled();

    update(true);
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
    act(() => appState.listeners.forEach((listener) => listener('background')));
    settle(view(10.5, 20.9));
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);
  });

  it('drops a response arriving after the app leaves the foreground and reloads on return', async () => {
    const late = deferred();
    getTerritoryClaims.mockReturnValueOnce(late.promise);
    render();
    settle(view(10.1, 20.4));
    await flush();
    act(() => appState.listeners.forEach((listener) => listener('background')));
    await act(async () => late.resolve(response([claim('stale')])));
    expect(latest.claims).toEqual([]);
    act(() => appState.listeners.forEach((listener) => listener('active')));
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
    expect(latest.claims.map((entry) => entry.id)).toEqual(['a']);
  });

  it('drops an answer meant for the previous runner', async () => {
    const late = deferred();
    getTerritoryClaims.mockReturnValueOnce(late.promise);
    render();
    settle(view(10.1234, 20.4567));
    await flush();
    update(true, 'runner-b');
    await act(async () => late.resolve(response([claim('stale')])));
    expect(latest.claims).toEqual([]);
    expect(latest.status).toBe('idle');
  });

  it('says it failed, stays quiet on the same ground, and retries on a toggle', async () => {
    getTerritoryClaims.mockRejectedValueOnce(new Error('offline'));
    render();
    settle(view(10.1234, 20.4567));
    await flush();
    expect(latest.status).toBe('failed');
    settle(view(10.1235, 20.4567));
    await flush();
    expect(getTerritoryClaims).toHaveBeenCalledTimes(1);

    update(false);
    update(true);
    await flush(0);
    expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
    expect(latest.status).toBe('ready');
  });

  it('says when the answer was cut short', async () => {
    getTerritoryClaims.mockResolvedValueOnce(response([claim('a')], true));
    render();
    settle(view(10.1234, 20.4567));
    await flush();
    expect(latest.status).toBe('truncated');
  });
});
