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
  'TURFR reads two things from Health Connect, and only after you tap Connect: your runs, with their routes, and your heart rate during them.',
  'Runs your watch saved come in like runs you record in TURFR. Your heart rate is only for you. It never changes your score, XP or turf.',
  'TURFR never writes to Health Connect, and never reads steps, sleep, weight or anything else.',
  'Disconnect any time in Watches and devices. You choose whether the runs it added stay.'
] as const;

export const READ_PRIVACY_NOTICE = 'Read the privacy notice';
export const HEALTH_PERMISSIONS_DONE = 'Done';
