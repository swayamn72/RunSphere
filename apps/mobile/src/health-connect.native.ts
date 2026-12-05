import { Platform } from 'react-native';
import {
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  readRecords,
  requestExerciseRoute,
  requestPermission,
  revokeAllPermissions,
  type BackgroundAccessPermission,
  type Permission
} from 'react-native-health-connect';
import {
  HEALTH_CONNECT_RUNNING,
  HEALTH_CONNECT_TREADMILL,
  accessFromGranted,
  availabilityFromSdkStatus,
  deviceName,
  heartRateFromLibrary,
  routeFromLibrary,
  routeFromPoints,
  type HealthConnectAccess,
  type HealthConnectSession,
  type HealthConnectSource
} from './health-connect-model';

/**
 * Health Connect on Android (ADR-0020 step 4b), through
 * `react-native-health-connect` (pinned at 4.1.3). The library registers its
 * permission sheet as the app starts, but asks nothing until `requestAccess`.
 * Only reads: TURFR never writes into Health Connect. iOS loads this file too
 * and gets nothing, since the library is Android only.
 */

const PERMISSIONS: Permission[] = [
  { accessType: 'read', recordType: 'ExerciseSession' },
  { accessType: 'read', recordType: 'HeartRate' }
];

/**
 * Asked on its own, after the runs themselves: Android's docs don't say what
 * asking for it does where background reads don't exist (older Health
 * Connect), so it can never cost the runner the connection. Without it, runs
 * still come in when the app opens.
 */
const BACKGROUND: BackgroundAccessPermission[] = [
  { accessType: 'read', recordType: 'BackgroundAccessPermission' }
];

const NO_ACCESS: HealthConnectAccess = { exercise: false, heartRate: false, background: false };

let ready: Promise<boolean> | undefined;
/** The client must be set up once before any other call. */
const initialized = () => {
  ready ??= initialize().catch(() => {
    ready = undefined;
    return false;
  });
  return ready;
};

const onAndroid = Platform.OS === 'android';

export const healthConnect: HealthConnectSource = {
  availability: async () => {
    if (!onAndroid) return 'unavailable';
    try {
      return availabilityFromSdkStatus(await getSdkStatus());
    } catch {
      return 'unavailable';
    }
  },
  requestAccess: async () => {
    if (!onAndroid || !(await initialized())) return NO_ACCESS;
    const access = accessFromGranted(await requestPermission(PERMISSIONS));
    if (!access.exercise || access.background) return access;
    try {
      await requestPermission(BACKGROUND);
      return accessFromGranted(await getGrantedPermissions());
    } catch {
      return access;
    }
  },
  grantedAccess: async () => {
    if (!onAndroid || !(await initialized())) return NO_ACCESS;
    return accessFromGranted(await getGrantedPermissions());
  },
  runningSessions: async (from, to) => {
    if (!onAndroid || !(await initialized())) return [];
    const sessions: HealthConnectSession[] = [];
    let pageToken: string | undefined;
    do {
      const page = await readRecords('ExerciseSession', {
        timeRangeFilter: {
          operator: 'between',
          startTime: from.toISOString(),
          endTime: to.toISOString()
        },
        ascendingOrder: true,
        pageSize: 100,
        ...(pageToken ? { pageToken } : {})
      });
      for (const record of page.records) {
        const id = record.metadata?.id;
        if (
          !id ||
          (record.exerciseType !== HEALTH_CONNECT_RUNNING &&
            record.exerciseType !== HEALTH_CONNECT_TREADMILL)
        )
          continue;
        const device = deviceName(record.metadata?.device);
        sessions.push({
          id,
          startTime: record.startTime,
          endTime: record.endTime,
          treadmill: record.exerciseType === HEALTH_CONNECT_TREADMILL,
          ...(device ? { device } : {}),
          route: routeFromLibrary(record.exerciseRoute)
        });
      }
      pageToken = page.pageToken || undefined;
    } while (pageToken);
    return sessions;
  },
  requestRoute: async (sessionId) => {
    if (!onAndroid || !(await initialized())) return { kind: 'none' };
    try {
      return routeFromPoints(await requestExerciseRoute(sessionId));
    } catch {
      // The runner said no, or closed the sheet.
      return { kind: 'ask' };
    }
  },
  heartRate: async (from, to) => {
    if (!onAndroid || !(await initialized())) return [];
    const records: unknown[] = [];
    let pageToken: string | undefined;
    do {
      const page = await readRecords('HeartRate', {
        timeRangeFilter: {
          operator: 'between',
          startTime: from.toISOString(),
          endTime: to.toISOString()
        },
        ascendingOrder: true,
        pageSize: 500,
        ...(pageToken ? { pageToken } : {})
      });
      records.push(...page.records);
      pageToken = page.pageToken || undefined;
    } while (pageToken);
    return heartRateFromLibrary(records);
  },
  disconnect: async () => {
    if (!onAndroid || !(await initialized())) return;
    await revokeAllPermissions();
  }
};
