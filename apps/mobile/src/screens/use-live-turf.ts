import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { TerritoryClaim, TerritoryClaimBounds } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { boundsContain, mapDataTier } from './territory-claim-model';

export type LiveTurfStatus = 'idle' | 'loading' | 'ready' | 'failed' | 'zoom-out' | 'truncated';

type LiveTurfApi = Pick<MobileApiClient, 'getTerritoryClaims'>;

/**
 * Requests go out on a fixed 0.01° grid, padded by at least one cell and
 * snapped outwards, so the server sees a coarse box rather than where the
 * runner is, and a step across a grid line stays inside the box already held.
 */
const GRID_STEPS_PER_DEGREE = 100;
/** Under the server's 2° span limit (`paddedClaimBounds`), far wider than a run needs. */
const MAX_SPAN_DEGREES = 1.99;
/** Camera settles arrive with every followed GPS fix; look once per window. */
export const LIVE_TURF_COALESCE_MS = 500;
/** A long loop may stay in one box while ownership changes. Refresh on a later
 * camera update, without running a polling timer when the map is still. */
const REFRESH_AFTER_MS = 60_000;

const NO_CLAIMS: readonly TerritoryClaim[] = [];

const snap = (value: number, round: (value: number) => number) =>
  round(value * GRID_STEPS_PER_DEGREE) / GRID_STEPS_PER_DEGREE;

const validBounds = ({ west, south, east, north }: TerritoryClaimBounds) =>
  [west, south, east, north].every(Number.isFinite) &&
  west >= -180 &&
  east <= 180 &&
  south >= -90 &&
  north <= 90 &&
  west < east &&
  south < north;

/** The coarse box asked for, or undefined when the view is not a plain west-to-east box. */
export const liveTurfBox = (bounds: TerritoryClaimBounds): TerritoryClaimBounds | undefined => {
  if (!validBounds(bounds)) return undefined;
  const cell = 1 / GRID_STEPS_PER_DEGREE;
  const padX = Math.max((bounds.east - bounds.west) * 0.125, cell);
  const padY = Math.max((bounds.north - bounds.south) * 0.125, cell);
  return {
    west: Math.max(-180, snap(bounds.west - padX, Math.floor)),
    south: Math.max(-90, snap(bounds.south - padY, Math.floor)),
    east: Math.min(180, snap(bounds.east + padX, Math.ceil)),
    north: Math.min(90, snap(bounds.north + padY, Math.ceil))
  };
};

const area = (box: TerritoryClaimBounds) => (box.east - box.west) * (box.north - box.south);

/**
 * Territory polygons under a Turf run's map. Asks again only when the view
 * leaves the cached box, the answer ages or the user zooms into a truncated area. Never
 * while backgrounded, off or without an api, and never holds up recording:
 * `onViewport` only stores the view and starts at most one timer.
 */
export function useLiveTurf(api: LiveTurfApi | undefined, enabled: boolean, identity: string) {
  const [claims, setClaims] = useState<readonly TerritoryClaim[]>(NO_CLAIMS);
  const [status, setStatus] = useState<LiveTurfStatus>('idle');
  const [active, setActive] = useState(
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive'
  );
  const running = Boolean(api) && enabled && active;

  const apiRef = useRef(api);
  apiRef.current = api;
  const live = useRef(running);
  live.current = running;

  const viewport = useRef<{ bounds: TerritoryClaimBounds; zoom: number } | undefined>(undefined);
  const lastRead = useRef<
    | {
        box: TerritoryClaimBounds;
        status: 'ready' | 'truncated' | 'failed';
        expiresAt: number;
      }
    | undefined
  >(undefined);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    generation.current += 1;
    inFlight.current = false;
    if (lastRead.current?.status === 'failed') lastRead.current = undefined;
  }, []);

  const forget = useCallback(() => {
    lastRead.current = undefined;
    setClaims(NO_CLAIMS);
    setStatus('idle');
  }, []);

  const evaluate = useRef<() => void>(() => undefined);
  evaluate.current = () => {
    const view = viewport.current;
    const client = apiRef.current;
    if (!view || !client || !live.current || inFlight.current) return;
    const box = liveTurfBox(view.bounds);
    if (!box) return;
    if (
      mapDataTier(view.zoom) === 'clusters' ||
      box.east - box.west > MAX_SPAN_DEGREES ||
      box.north - box.south > MAX_SPAN_DEGREES
    ) {
      setStatus('zoom-out');
      return;
    }
    const held = lastRead.current;
    if (
      held &&
      Date.now() < held.expiresAt &&
      boundsContain(held.box, view.bounds) &&
      !(held.status === 'truncated' && area(box) < area(held.box) / 2)
    ) {
      setStatus(held.status);
      return;
    }
    const mine = ++generation.current;
    inFlight.current = true;
    setStatus('loading');
    const load = async () => {
      let response;
      try {
        response = await client.getTerritoryClaims(box, false);
      } catch {
        // A map failure must not affect a recording, even when already offline.
      }
      if (mine !== generation.current) return;
      inFlight.current = false;
      const status = !response ? 'failed' : response.truncated ? 'truncated' : 'ready';
      lastRead.current = { box, status, expiresAt: Date.now() + REFRESH_AFTER_MS };
      if (response) setClaims(response.claims);
      setStatus(status);
      // A pan during the request may already have put the camera beyond the box.
      if (view !== viewport.current) evaluate.current();
    };
    void load();
  };

  const onViewport = useCallback((bounds: TerritoryClaimBounds, zoom: number) => {
    if (!validBounds(bounds) || !Number.isFinite(zoom)) return;
    viewport.current = { bounds, zoom };
    // Coalesce, never reset: following settles the camera on every fix, so a
    // resetting debounce would never fire.
    if (!live.current || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      evaluate.current();
    }, LIVE_TURF_COALESCE_MS);
  }, []);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => listener.remove();
  }, []);

  // Another runner starts from nothing, the last view included.
  useEffect(
    () => () => {
      stop();
      viewport.current = undefined;
      forget();
    },
    [forget, identity, stop]
  );

  // Off (or no api) drops the ground; backgrounded keeps it but drops the request.
  useEffect(() => {
    if (!api || !enabled) forget();
  }, [api, enabled, forget]);

  // Back on: look at the stored view at once, so a toggle retries without the camera moving.
  useEffect(() => {
    if (!running) return;
    evaluate.current();
    return stop;
  }, [running, stop]);

  return { claims, status, onViewport };
}
