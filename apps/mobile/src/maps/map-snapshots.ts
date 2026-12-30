import { StaticMapImageManager, type StyleSpecification } from '@maplibre/maplibre-react-native';
import type { SnapshotCamera } from './map-snapshot-model';

/** Android never answers when a snapshot fails, so waiting has to end here. */
export const SNAPSHOT_TIMEOUT_MS = 12_000;
/** Only what Home shows, in a couple of themes. */
const KEPT = 24;

const pictures = new Map<string, string>();
let queue: Promise<unknown> = Promise.resolve();

export const cachedSnapshot = (key: string): string | undefined => pictures.get(key);

/**
 * A still picture of the map, kept for this app session. One at a time: each
 * one starts its own map renderer, and several at once stall a cheaper phone.
 */
export const takeSnapshot = (
  key: string,
  mapStyle: StyleSpecification,
  camera: SnapshotCamera,
  timeoutMs = SNAPSHOT_TIMEOUT_MS
): Promise<string | undefined> => {
  const take = async () => {
    const known = pictures.get(key);
    if (known) return known;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const uri = await Promise.race([
        StaticMapImageManager.createImage({ mapStyle, ...camera, output: 'file', logo: false }),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), timeoutMs);
        })
      ]);
      if (!uri) return undefined;
      if (pictures.size >= KEPT) pictures.delete(pictures.keys().next().value!);
      pictures.set(key, uri);
      return uri;
    } catch {
      return undefined;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const result = queue.then(take);
  queue = result;
  return result;
};

/** For tests only. */
export const resetSnapshots = (): void => {
  pictures.clear();
  queue = Promise.resolve();
};
