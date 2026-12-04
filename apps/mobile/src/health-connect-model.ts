/**
 * Reading runs a watch synced into Health Connect on Android (ADR-0020,
 * step 4b). This is the shape the app sees; the native module is behind it
 * in `health-connect.native.ts`, and tests and iOS get `health-connect.ts`,
 * which has none.
 *
 * Nothing here asks for anything on its own: permission is asked only from
 * the connect step the runner starts (ADR-0020 decision 7, step 4c).
 */

/** Health Connect's own exercise types for running (`ExerciseSessionRecord`). */
export const HEALTH_CONNECT_RUNNING = 56;
export const HEALTH_CONNECT_TREADMILL = 57;

/** What a phone offers: Health Connect ready, there but needing an update, or none. */
export type HealthConnectAvailability = 'available' | 'needs-update' | 'unavailable';

/** Health Connect's `SdkAvailabilityStatus` codes, as the library returns them. */
export const availabilityFromSdkStatus = (status: number): HealthConnectAvailability =>
  status === 3 ? 'available' : status === 2 ? 'needs-update' : 'unavailable';

/** What the runner allowed when asked. Runs can't be read without `exercise`. */
export interface HealthConnectAccess {
  readonly exercise: boolean;
  readonly heartRate: boolean;
}

/** One running session as Health Connect holds it, before its route is read. */
export interface HealthConnectSession {
  /** Health Connect's id for it; the server's `sourceActivityId`. */
  readonly id: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly treadmill: boolean;
  /** "Galaxy Watch6", from the record's device, or the app that wrote it. */
  readonly device?: string;
}

export interface HealthConnectSource {
  availability(): Promise<HealthConnectAvailability>;
  /** Shows Android's own permission sheet. Only from a tap on "Connect". */
  requestAccess(): Promise<HealthConnectAccess>;
  /** What is allowed now, without asking. */
  grantedAccess(): Promise<HealthConnectAccess>;
  /** Running sessions (not walks or rides) that started in the window, oldest first. */
  runningSessions(from: Date, to: Date): Promise<HealthConnectSession[]>;
}

/** A record's device, as a short name for the run's badge, or nothing. */
export const deviceName = (device?: {
  readonly manufacturer?: string;
  readonly model?: string;
}): string | undefined => {
  const manufacturer = device?.manufacturer?.trim() || undefined;
  const model = device?.model?.trim() || undefined;
  const name =
    manufacturer && model && !model.toLowerCase().startsWith(manufacturer.toLowerCase())
      ? `${manufacturer} ${model}`
      : (model ?? manufacturer);
  return name ? name.slice(0, 80) : undefined;
};

/** Which permissions came back granted, from the record types the library reports. */
export const accessFromGranted = (
  granted: ReadonlyArray<{ readonly accessType: string; readonly recordType: string }>
): HealthConnectAccess => ({
  exercise: granted.some(
    (permission) => permission.accessType === 'read' && permission.recordType === 'ExerciseSession'
  ),
  heartRate: granted.some(
    (permission) => permission.accessType === 'read' && permission.recordType === 'HeartRate'
  )
});
