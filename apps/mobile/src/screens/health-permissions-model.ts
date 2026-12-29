/**
 * Why TURFR asks for Health Connect (ADR-0020 step 4d). Android opens the app
 * here from Health Connect's own "why does this app need access" links
 * (Android 13 and older: `ACTION_SHOW_PERMISSIONS_RATIONALE`; 14 and newer:
 * `VIEW_PERMISSION_USAGE`). `MainActivity` turns both into
 * `runsphere://health-permissions`, so the app reads it like any link. Google
 * Play's Health Connect review requires this screen and the privacy notice
 * link on it. It works signed out: a reviewer may open it from settings.
 */

export const HEALTH_PERMISSIONS_LINK = 'runsphere://health-permissions';

export const isHealthPermissionsLink = (url: string | null | undefined): boolean =>
  (url?.trim() ?? '').replace(/\/$/, '') === HEALTH_PERMISSIONS_LINK;

export const HEALTH_PERMISSIONS_TITLE = 'Why TURFR asks for Health Connect';

export const HEALTH_PERMISSIONS_LINES = [
  'After you connect, TURFR reads your watch runs, routes and heart rate to add them to your run log.',
  'Only you can see your heart rate. It has no effect on scores, XP or turf.',
  'TURFR reads no other data and never writes to Health Connect.',
  'Disconnect in Settings under Devices & connections. You can keep or delete imported runs.'
] as const;

export const READ_PRIVACY_NOTICE = 'Read the privacy notice';
export const HEALTH_PERMISSIONS_DONE = 'Done';
