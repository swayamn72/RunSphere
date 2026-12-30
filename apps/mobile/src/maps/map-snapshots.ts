import { StaticMapImageManager, type StyleSpecification } from '@maplibre/maplibre-react-native';
import type { SnapshotCamera } from './map-snapshot-model';

/** Android never answers when a snapshot fails, so waiting has to end here. */
export const SNAPSHOT_TIMEOUT_MS = 12_000;
/** Only what Home shows, in a couple of themes. */
const KEPT = 24;
/** Pictures live in memory as base64 text, about a byte a character. */
export const SNAPSHOT_CACHE_BYTES = 12 * 1024 * 1024;

const pictures = new Map<string, string>();
let keptBytes = 0;
let generation = 0;
let queue: Promise<unknown> = Promise.resolve();
/** The native call still running, which can outlast its timeout. */
let outstanding: symbol | undefined;

export const cachedSnapshot = (key: string): string | undefined => pictures.get(key);

/** Changes on every clear, so work begun before one can tell. */
export const snapshotGeneration = (): number => generation;

const keep = (key: string, uri: string): void => {
  if (uri.length > SNAPSHOT_CACHE_BYTES) return;
  for (const [oldest, old] of pictures) {
    if (pictures.size < KEPT && keptBytes + uri.length <= SNAPSHOT_CACHE_BYTES) break;
    pictures.delete(oldest);
    keptBytes -= old.length;
  }
  pictures.set(key, uri);
  keptBytes += uri.length;
};

/**
 * A still picture of the map, kept for this app session. One at a time: each
 * one starts its own map renderer, and several at once stall a cheaper phone.
 * A native call can't be cancelled, so after a timeout the others get no
 * picture, without waiting, until that call really ends.
 */
export const takeSnapshot = (
  key: string,
  mapStyle: StyleSpecification,
  camera: SnapshotCamera,
  timeoutMs = SNAPSHOT_TIMEOUT_MS,
  wanted: () => boolean = () => true
): Promise<string | undefined> => {
  const asked = generation;
  const take = async () => {
    if (asked !== generation || !wanted()) return undefined;
    const known = pictures.get(key);
    if (known) return known;
    if (outstanding) return undefined;

    const call = Symbol(key);
    outstanding = call;
    const draw = async () => {
      try {
        // Base64, because a file would stay on the phone after log out.
        return await StaticMapImageManager.createImage({
          mapStyle,
          ...camera,
          output: 'base64',
          logo: false
        });
      } catch {
        return undefined;
      } finally {
        if (outstanding === call) outstanding = undefined;
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const drawn = await Promise.race([
      draw(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      })
    ]);
    clearTimeout(timer);
    if (!drawn || asked !== generation) return undefined;
    const uri = drawn.startsWith('data:') ? drawn : `data:image/png;base64,${drawn}`;
    keep(key, uri);
    return uri;
  };
  const result = queue.then(take);
  queue = result;
  return result;
};

/**
 * Forgets every picture, and any still queued or being drawn. The running
 * native call keeps its place: it can't be stopped, and two must not overlap.
 */
export const clearSnapshots = (): void => {
  generation += 1;
  pictures.clear();
  keptBytes = 0;
};

/** For tests only. */
export const resetSnapshots = (): void => {
  clearSnapshots();
  queue = Promise.resolve();
  outstanding = undefined;
};
