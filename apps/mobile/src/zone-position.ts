import * as Location from 'expo-location';

const POSITION_TIMEOUT_MS = 10_000;

/** Indoors a position can take forever; the runner must get an answer. Settings uses it too. */
export const currentZonePosition = async () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('position timed out')), POSITION_TIMEOUT_MS);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
