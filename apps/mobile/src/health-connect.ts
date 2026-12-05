import type { HealthConnectSource } from './health-connect-model';

/**
 * Off everywhere but an Android build (`health-connect.native.ts`): tests,
 * web and iOS have no Health Connect.
 */
export const healthConnect: HealthConnectSource = {
  availability: async () => 'unavailable',
  requestAccess: async () => ({ exercise: false, heartRate: false, background: false }),
  grantedAccess: async () => ({ exercise: false, heartRate: false, background: false }),
  runningSessions: async () => [],
  requestRoute: async () => ({ kind: 'none' }),
  heartRate: async () => [],
  disconnect: async () => undefined
};
