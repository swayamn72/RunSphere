import type {
  InboxEntry,
  NotificationCategory,
  NotificationKind,
  NotificationPreferences,
  NotificationPreferencesUpdateRequest
} from '@runsphere/contracts';
import { AuthFailure } from '../auth-failure';
import type { FocusedSurface } from '../activity-flow';
import type { Tab } from '../navigation/types';
import { CLUBS_ENABLED } from '../launch-features';

/**
 * The notification inbox and its delivery preferences (milestone 2.9), drawn by
 * `NotificationsScreen` and `NotificationSettingsScreen`.
 *
 * The inbox is the source of truth (ADR-0009): a push only wakes the device
 * with an id, and this screen is where the entry is actually read. The
 * preferences below are the same ones the worker's push decision reads, so
 * turning a category off here is what stops a push, not a client-side filter.
 */

export type NotificationsRemoteState =
  'loading' | 'ready' | 'empty' | 'offline' | 'error' | 'configuration' | 'session-expired';

export const notificationsErrorState = (error: unknown): NotificationsRemoteState => {
  if (!(error instanceof AuthFailure)) return 'error';
  if (error.kind === 'configuration') return 'configuration';
  if (error.kind === 'invalid-credentials') return 'session-expired';
  if (error.kind === 'network' || error.kind === 'tls') return 'offline';
  return 'error';
};

export const inboxState = (entries: readonly InboxEntry[]): NotificationsRemoteState =>
  entries.length ? 'ready' : 'empty';

/** Short label for the kind, in the account's own vocabulary. */
export const NOTIFICATION_KIND_LABEL: Readonly<Record<NotificationKind, string>> = {
  friend_request: 'Friend request',
  challenge_invite: 'Challenge',
  challenge_finished: 'Challenge',
  club_invite: 'Club',
  competition: 'Competition',
  territory_season: 'Turf',
  territory_claim: 'Your ground',
  quest: 'Quest',
  streak: 'Streak',
  account: 'Account',
  system: 'TURFR'
};

/**
 * Where an entry can actually take the reader.
 *
 * Matched on the link the catalogue writes, not on the kind, so a link and its
 * destination cannot drift apart: `notification-catalogue.ts` is the only
 * thing that mints these, and every prefix here appears there.
 *
 * A kind with no tab to open offers no navigation rather than a dead end.
 * Turf notices land on the tab, not on the specific claim — `screens.md` asks
 * for "Turf → highlight claim" and the claim id is in the link ready for it,
 * but no screen takes one yet, and a button that opens the wrong claim would
 * be worse than a button that opens the map.
 */
export type NotificationTarget = 'challenges' | 'friends' | 'map' | 'quests' | 'home' | 'safety';

export const notificationTarget = (entry: InboxEntry): NotificationTarget | undefined => {
  const link = entry.deepLink ?? '';
  if (link.startsWith('runsphere://challenges/')) return 'challenges';
  if (link.startsWith('runsphere://turf')) return 'map';
  if (link.startsWith('runsphere://explore')) return 'quests';
  if (link.startsWith('runsphere://home')) return 'home';
  if (link.startsWith('runsphere://safety')) return 'safety';
  if (entry.kind === 'friend_request') return 'friends';
  return undefined;
};

/**
 * The tab each destination is on. Data rather than a chain of comparisons in
 * `App.tsx`, so adding a destination cannot silently keep sending it to one
 * surface — which is what the previous `target === 'friends' ? ... : ...` did
 * to everything that was not a friend request.
 */
export const NOTIFICATION_TARGET_TAB: Readonly<Record<NotificationTarget, Tab>> = {
  challenges: 'Home',
  friends: 'Social',
  map: 'Run',
  quests: 'Home',
  home: 'Home',
  // Safety & privacy is a Profile sub-screen; the inbox is on Profile too and
  // opens it directly (`ProductScreens.tsx`).
  safety: 'Profile'
};

/**
 * Destinations that are not tabs of their own open over one.
 *
 * Challenges and the quest catalogue both live above Home in the five-tab
 * bar, so the tab alone would land somebody on the dashboard and leave them to
 * find the notice's subject themselves.
 */
export const NOTIFICATION_TARGET_FOCUS: Readonly<Record<NotificationTarget, FocusedSurface>> = {
  challenges: 'challenges',
  friends: 'none',
  map: 'none',
  quests: 'quests',
  home: 'none',
  safety: 'none'
};

export const NOTIFICATION_TARGET_LABEL: Readonly<Record<NotificationTarget, string>> = {
  challenges: 'Open challenges',
  friends: 'Open friends',
  map: 'Open Turf',
  quests: 'Open quests',
  home: 'Open Home',
  safety: 'Open Safety'
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const KOLKATA_OFFSET_MS = 19_800_000;

/**
 * Age without `Intl`, which Hermes builds do not always carry. Beyond a week
 * the Asia/Kolkata calendar date is shown, matching the day boundary the
 * server scores on.
 */
export const notificationAgeLabel = (createdAt: string, now: Date = new Date()): string => {
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created)) return '';
  const elapsed = now.getTime() - created;
  if (elapsed < MINUTE) return 'Just now';
  if (elapsed < HOUR) {
    const minutes = Math.floor(elapsed / MINUTE);
    return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  }
  if (elapsed < DAY) {
    const hours = Math.floor(elapsed / HOUR);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  if (elapsed < 7 * DAY) {
    const days = Math.floor(elapsed / DAY);
    return days === 1 ? 'Yesterday' : `${days} days ago`;
  }
  return new Date(created + KOLKATA_OFFSET_MS).toISOString().slice(0, 10);
};

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** The age as a list row shows it. Screen readers get `notificationAgeLabel`. */
export const notificationShortAge = (createdAt: string, now: Date = new Date()): string => {
  const created = Date.parse(createdAt);
  if (!Number.isFinite(created)) return '';
  const elapsed = now.getTime() - created;
  if (elapsed < MINUTE) return 'Now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} d`;
  const date = new Date(created + KOLKATA_OFFSET_MS);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

export interface InboxRow {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly createdAt: string;
  readonly kindLabel: string;
  readonly title: string;
  readonly body: string;
  readonly ageLabel: string;
  readonly shortAge: string;
  readonly unread: boolean;
  readonly target: NotificationTarget | undefined;
  readonly accessibilityLabel: string;
}

export const inboxRows = (
  entries: readonly InboxEntry[],
  now: Date = new Date()
): readonly InboxRow[] =>
  entries.map((entry) => {
    const ageLabel = notificationAgeLabel(entry.createdAt, now);
    const unread = entry.readAt === undefined;
    const kind = NOTIFICATION_KIND_LABEL[entry.kind];
    const kindLabel = entry.title.toLowerCase().includes(kind.toLowerCase()) ? '' : kind;
    // Older inbox entries repeat the title. Preserve personal messages and
    // custom text, including the place, rank and points in weekly summaries.
    const body =
      entry.kind === 'friend_request' &&
      !kindLabel &&
      entry.body === 'Someone sent you a friend request.'
        ? ''
        : entry.kind === 'territory_season' && entry.title === 'Your week in Turf'
          ? entry.body.replace(/^Week summary: /, '')
          : entry.body;
    return {
      id: entry.id,
      kind: entry.kind,
      createdAt: entry.createdAt,
      kindLabel,
      title: entry.title,
      body,
      ageLabel,
      shortAge: notificationShortAge(entry.createdAt, now),
      unread,
      target: notificationTarget(entry),
      accessibilityLabel: [
        unread && 'Unread.',
        kindLabel && `${kindLabel}.`,
        `${entry.title}.`,
        body,
        ageLabel && `${ageLabel}.`
      ]
        .filter(Boolean)
        .join(' ')
    };
  });

export type InboxSectionTitle = 'Today' | 'Yesterday' | 'Earlier';

export interface InboxSection {
  readonly title: InboxSectionTitle;
  readonly rows: readonly InboxRow[];
}

export interface InboxLayout {
  /** The newest unread news about ground you hold, shown as the dark card. */
  readonly hero: InboxRow | undefined;
  readonly sections: readonly InboxSection[];
}

const kolkataDay = (time: number): number => Math.floor((time + KOLKATA_OFFSET_MS) / DAY);

/**
 * The inbox as the screen draws it: at most one dark card for ground somebody
 * just ran at, then everything else by day. The card is only for unread news,
 * so once seen it becomes an ordinary row and the list stays calm.
 */
export const inboxLayout = (rows: readonly InboxRow[], now: Date = new Date()): InboxLayout => {
  const hero = rows
    .filter((row) => row.unread && row.kind === 'territory_claim')
    .reduce<InboxRow | undefined>(
      (newest, row) =>
        newest && Date.parse(newest.createdAt) >= Date.parse(row.createdAt) ? newest : row,
      undefined
    );
  const today = kolkataDay(now.getTime());
  const titleFor = (row: InboxRow): InboxSectionTitle => {
    const day = kolkataDay(Date.parse(row.createdAt));
    // A phone clock running slow can put a new entry in the future.
    if (day >= today) return 'Today';
    return day === today - 1 ? 'Yesterday' : 'Earlier';
  };
  const rest = rows.filter((row) => row !== hero);
  return {
    hero,
    sections: (['Today', 'Yesterday', 'Earlier'] as const)
      .map((title) => ({ title, rows: rest.filter((row) => titleFor(row) === title) }))
      .filter((section) => section.rows.length > 0)
  };
};

export const unreadIds = (entries: readonly InboxEntry[]): readonly string[] =>
  entries.filter((entry) => entry.readAt === undefined).map((entry) => entry.id);

/**
 * The accessible name for a notifications button carrying an unread marker.
 *
 * `undefined` when nothing is unread, which is also what keeps the dashboard's
 * badge off: the dot is decoration over this name, so an absent name and an
 * absent dot cannot disagree. A count is spoken even though the badge shows
 * none, because "3 unread" is the fact a screen reader needs and a bare dot
 * conveys nothing.
 */
export const unreadBadgeLabel = (unreadCount: number): string | undefined => {
  const unread = Math.max(0, Math.trunc(unreadCount));
  if (!unread) return undefined;
  return `Notifications, ${unread} unread`;
};

/**
 * Categories nothing sends yet, so their switches stay off the screen: quests
 * are never assigned and nothing counts consecutive runs
 * (`NOTIFICATION_TYPES_WITHOUT_PRODUCERS`). The saved choice is untouched. Take
 * a category out of here when its first notice ships.
 */
export const NOTIFICATION_CATEGORIES_WITHOUT_ALERTS: readonly NotificationCategory[] = ['progress'];

/** Categories in the order the settings list presents them. */
export const NOTIFICATION_CATEGORY_ORDER: readonly NotificationCategory[] = (
  ['territory', 'challenges', 'friends', 'clubs', 'competitions', 'progress', 'account'] as const
).filter(
  (category) =>
    (CLUBS_ENABLED || category !== 'clubs') &&
    !NOTIFICATION_CATEGORIES_WITHOUT_ALERTS.includes(category)
);

export const NOTIFICATION_CATEGORY_LABEL: Readonly<Record<NotificationCategory, string>> = {
  friends: 'Friend requests',
  challenges: 'Challenges',
  clubs: 'Clubs',
  competitions: 'Competitions',
  territory: 'Turf',
  progress: 'Quests and progress',
  account: 'Your account',
  marketing: 'News from TURFR'
};

export const NOTIFICATION_CATEGORY_HINT: Readonly<Partial<Record<NotificationCategory, string>>> = {
  clubs: 'Club alerts aren’t available yet.',
  territory: 'Ground you lose or keep, your weekly rank and month-end results.'
};

export const toggleCategory = (
  preferences: NotificationPreferences,
  category: NotificationCategory
): NotificationPreferences => ({
  ...preferences,
  categories: { ...preferences.categories, [category]: !preferences.categories[category] }
});

/**
 * Asia/Kolkata is the launch geography and the zone every server-side period
 * is scored in, so quiet hours are stored against it rather than a device
 * setting that could drift from the boundary the cap counts on.
 */
export const QUIET_HOURS_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_QUIET_HOURS = { start: '22:00', end: '07:00', timezone: QUIET_HOURS_TIMEZONE };

export const setQuietHoursEnabled = (
  preferences: NotificationPreferences,
  enabled: boolean
): NotificationPreferences => {
  if (!enabled) {
    // Removing the key, not blanking it: the update sends an explicit null and
    // `exactOptionalPropertyTypes` will not accept `quietHours: undefined`.
    const rest: NotificationPreferences = {
      categories: preferences.categories,
      maxPerDay: preferences.maxPerDay,
      channels: preferences.channels,
      marketingConsent: preferences.marketingConsent
    };
    return rest;
  }
  return { ...preferences, quietHours: preferences.quietHours ?? DEFAULT_QUIET_HOURS };
};

const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export const isClockTime = (value: string): boolean => CLOCK.test(value);

export const setQuietHoursEdge = (
  preferences: NotificationPreferences,
  edge: 'start' | 'end',
  value: string
): NotificationPreferences => {
  if (!CLOCK.test(value)) return preferences;
  const quietHours = preferences.quietHours ?? DEFAULT_QUIET_HOURS;
  return { ...preferences, quietHours: { ...quietHours, [edge]: value } };
};

export const quietHoursSummary = (preferences: NotificationPreferences): string =>
  preferences.quietHours
    ? `${preferences.quietHours.start} to ${preferences.quietHours.end} India time`
    : 'Off';

/** The contract caps the daily maximum at 1-200; anything else is not saved. */
export const parseDailyCap = (raw: string): number | undefined => {
  if (!/^\d{1,3}$/.test(raw.trim())) return undefined;
  const value = Number(raw.trim());
  return value >= 1 && value <= 200 ? value : undefined;
};

export const setPushEnabled = (
  preferences: NotificationPreferences,
  push: boolean
): NotificationPreferences => ({ ...preferences, channels: { ...preferences.channels, push } });

/**
 * Campaign email consent (milestone 3.9). Turning it on sets all three
 * switches the server requires — the consent flag, the `marketing` category,
 * and the `email` channel — because a member who says yes here means yes, not
 * "yes, if two other toggles elsewhere also happen to be on".
 *
 * Turning it off is an unsubscribe, and clears all three for the same reason.
 */
export const setMarketingConsent = (
  preferences: NotificationPreferences,
  consented: boolean
): NotificationPreferences => ({
  ...preferences,
  marketingConsent: consented,
  categories: { ...preferences.categories, marketing: consented },
  channels: { ...preferences.channels, email: consented }
});

/** Said where consent is given, so what it covers is not a guess. */
export const MARKETING_CONSENT_HINT =
  'Off by default. Stop anytime, here or in any news email. Account emails still arrive.';

/**
 * Only what changed is sent. The route merges a partial body, so sending the
 * whole object would silently rewrite a field another device just changed.
 * Clearing quiet hours is an explicit `null`: `undefined` disappears in JSON
 * and would read as "leave it alone".
 */
export const preferencesDiff = (
  saved: NotificationPreferences,
  edited: NotificationPreferences
): NotificationPreferencesUpdateRequest => {
  const update: NotificationPreferencesUpdateRequest = {};
  if (JSON.stringify(saved.categories) !== JSON.stringify(edited.categories))
    update.categories = edited.categories;
  if (JSON.stringify(saved.channels) !== JSON.stringify(edited.channels))
    update.channels = edited.channels;
  if (saved.maxPerDay !== edited.maxPerDay) update.maxPerDay = edited.maxPerDay;
  if (saved.marketingConsent !== edited.marketingConsent)
    update.marketingConsent = edited.marketingConsent;
  if (JSON.stringify(saved.quietHours) !== JSON.stringify(edited.quietHours))
    update.quietHours = edited.quietHours ?? null;
  return update;
};

export const hasPreferenceEdits = (
  saved: NotificationPreferences,
  edited: NotificationPreferences
): boolean => Object.keys(preferencesDiff(saved, edited)).length > 0;

/**
 * Push cannot be delivered until FCM credentials and a native token source
 * exist, so the switch is presented as a preference that will be honoured
 * rather than as something working today. Saying nothing would let an account
 * believe a push is coming.
 */
export const PUSH_UNAVAILABLE_HINT =
  'Phone alerts aren’t ready yet. We’ll remember your choice. Everything still shows under the bell.';

export const notificationsStatusMessage = (
  state: NotificationsRemoteState,
  notice: string,
  unread: number
): string => {
  if (notice) return notice;
  if (state === 'configuration')
    return "Notifications aren't available right now. Try again later.";
  if (state === 'loading') return 'Loading notifications.';
  if (state === 'offline') return 'Notifications are unavailable offline.';
  if (state === 'error') return 'Notifications are unavailable.';
  if (unread === 1) return 'One unread notification.';
  if (unread > 1) return `${unread} unread notifications.`;
  return '';
};

/** The inbox before anything has arrived: say what will show up, not just that nothing has. */
export const NOTIFICATIONS_EMPTY_TITLE = 'No notifications yet';
export const NOTIFICATIONS_EMPTY = 'Turf news, challenges and friend requests show up here.';
