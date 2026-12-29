import type {
  HealthConnectAvailability,
  HealthConnectRoute,
  HealthConnectSession,
  HealthConnectSource,
  HeartRateSample
} from './health-connect-model';
import { deviceName, routeFromPoints } from './health-connect-model';

/**
 * Apple Health behind the same shape as Health Connect (ADR-0020), so the
 * upload, duplicate and disconnect rules are one piece of code. The Swift side
 * is `modules/turfr-health`; this is everything about it that can be tested.
 */
export interface AppleHealthModule {
  isAvailable(): boolean;
  requestAccess(): Promise<void>;
  /** Whether Apple's sheet was answered. Apple never says what the answer was. */
  wasAsked(): Promise<boolean>;
  runningWorkouts(from: number, to: number): Promise<unknown>;
  route(id: string): Promise<unknown>;
  heartRate(from: number, to: number): Promise<unknown>;
}

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    : [];

const isoFrom = (value: unknown): string | undefined => {
  if (typeof value !== 'number') return undefined;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
};

/** "Apple Watch" for any of them; otherwise whatever the maker calls it. */
const deviceFrom = (workout: Record<string, unknown>): string | undefined => {
  const text = (key: string) =>
    typeof workout[key] === 'string' ? (workout[key] as string) : undefined;
  if (text('productType')?.startsWith('Watch')) return 'Apple Watch';
  const manufacturer = text('manufacturer');
  const model = text('model');
  return deviceName({ ...(manufacturer ? { manufacturer } : {}), ...(model ? { model } : {}) });
};

/** Workouts typed in by hand are left out: there is no recording behind them. */
export const sessionsFromAppleHealth = (value: unknown): HealthConnectSession[] =>
  records(value).flatMap((workout): HealthConnectSession[] => {
    const id = workout['id'];
    const startTime = isoFrom(workout['startTime']);
    const endTime = isoFrom(workout['endTime']);
    if (typeof id !== 'string' || !id || !startTime || !endTime || workout['typedIn'] === true)
      return [];
    const device = deviceFrom(workout);
    return [
      {
        id,
        startTime,
        endTime,
        treadmill: workout['indoor'] === true,
        ...(device ? { device } : {}),
        // An hour is about 3,600 points, so a route is read only for a run
        // that is about to be sent.
        route: { kind: 'later' }
      }
    ];
  });

export const routeFromAppleHealth = (value: unknown): HealthConnectRoute =>
  routeFromPoints(
    records(value).map((point) => ({
      time: isoFrom(point['at']),
      latitude: point['latitude'],
      longitude: point['longitude'],
      horizontalAccuracy: { inMeters: point['accuracy'] },
      altitude: { inMeters: point['altitude'] }
    }))
  );

export const heartRateFromAppleHealth = (value: unknown): HeartRateSample[] =>
  records(value)
    .flatMap(({ at, bpm }) =>
      typeof at === 'number' &&
      Number.isFinite(at) &&
      typeof bpm === 'number' &&
      Number.isFinite(bpm)
        ? [{ at, bpm }]
        : []
    )
    .sort((left, right) => left.at - right.at);

export const appleHealthSource = (module: AppleHealthModule | null): HealthConnectSource => {
  const availability = async (): Promise<HealthConnectAvailability> =>
    module?.isAvailable() ? 'available' : 'unavailable';
  const granted = async () => {
    const asked = module ? await module.wasAsked() : false;
    return { exercise: asked, heartRate: asked };
  };
  return {
    kind: 'apple_health',
    supported: module !== null,
    availability,
    requestAccess: async () => {
      await module?.requestAccess();
      return granted();
    },
    grantedAccess: granted,
    runningSessions: async (from, to) =>
      module
        ? sessionsFromAppleHealth(await module.runningWorkouts(from.getTime(), to.getTime()))
        : [],
    requestRoute: async (id) =>
      module ? routeFromAppleHealth(await module.route(id)) : { kind: 'none' },
    heartRate: async (from, to) =>
      module ? heartRateFromAppleHealth(await module.heartRate(from.getTime(), to.getTime())) : [],
    // Apple lets only the runner take access back, in the Health app. TURFR
    // stops reading because this account is no longer marked connected.
    disconnect: async () => undefined
  };
};
