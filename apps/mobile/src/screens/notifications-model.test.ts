import { describe, expect, it } from 'vitest';
import type { InboxEntry, NotificationKind, NotificationPreferences } from '@runsphere/contracts';
import {
  NOTIFICATION_CATEGORY_BY_KIND,
  NOTIFICATION_KIND_BY_TYPE,
  NOTIFICATION_TYPES_WITHOUT_PRODUCERS
} from '@runsphere/domain';
import { AuthFailure } from '../auth-failure';
import {
  DEFAULT_QUIET_HOURS,
  NOTIFICATION_CATEGORY_LABEL,
  NOTIFICATION_CATEGORIES_WITHOUT_ALERTS,
  NOTIFICATION_CATEGORY_HINT,
  NOTIFICATION_CATEGORY_ORDER,
  NOTIFICATION_KIND_LABEL,
  NOTIFICATION_TARGET_LABEL,
  unreadBadgeLabel,
  NOTIFICATION_TARGET_FOCUS,
  NOTIFICATION_TARGET_TAB,
  hasPreferenceEdits,
  inboxLayout,
  inboxRows,
  inboxState,
  notificationAgeLabel,
  notificationShortAge,
  notificationTarget,
  type NotificationTarget,
  notificationsErrorState,
  notificationsStatusMessage,
  parseDailyCap,
  preferencesDiff,
  quietHoursSummary,
  setPushEnabled,
  setQuietHoursEdge,
  setQuietHoursEnabled,
  setMarketingConsent,
  toggleCategory,
  unreadIds,
  MARKETING_CONSENT_HINT
} from './notifications-model';

const NOW = new Date('2026-09-04T12:00:00.000Z');

const entry = (overrides: Partial<InboxEntry> = {}): InboxEntry => ({
  id: 'n-1',
  kind: 'challenge_invite',
  title: 'New challenge invite',
  body: 'A friend invited you to a challenge.',
  createdAt: '2026-09-04T11:30:00.000Z',
  ...overrides
});

const preferences = (
  overrides: Partial<NotificationPreferences> = {}
): NotificationPreferences => ({
  categories: {
    friends: true,
    challenges: true,
    clubs: true,
    competitions: true,
    territory: true,
    progress: true,
    account: true,
    marketing: false
  },
  maxPerDay: 50,
  channels: { push: true, email: false },
  marketingConsent: false,
  ...overrides
});

describe('inbox rows', () => {
  it('announces unread entries without repeating the kind in the title', () => {
    const [row] = inboxRows([entry()], NOW);
    expect(row!.kindLabel).toBe('');
    expect(row!.unread).toBe(true);
    expect(row!.accessibilityLabel).toContain('Unread. New challenge invite.');
    expect(row!.accessibilityLabel).toContain('30 minutes ago');
  });

  it('drops generic repeats while keeping personal and weekly details', () => {
    const request = entry({
      kind: 'friend_request',
      title: 'New friend request',
      body: 'Someone sent you a friend request.'
    });
    const [generic, personal, weekly] = inboxRows(
      [
        request,
        { ...request, body: 'Maya wants to add you.' },
        entry({
          kind: 'territory_season',
          title: 'Your week in Turf',
          body: 'Week summary: Rank #4 in Mumbai · 314 Turf points held.'
        })
      ],
      NOW
    );
    expect(generic!.body).toBe('');
    expect(generic!.accessibilityLabel).toBe('Unread. New friend request. 30 minutes ago.');
    expect(personal!.body).toBe('Maya wants to add you.');
    expect(weekly!.body).toBe('Rank #4 in Mumbai · 314 Turf points held.');
  });

  it('does not announce a read entry as unread', () => {
    const [row] = inboxRows([entry({ readAt: '2026-09-04T11:45:00.000Z' })], NOW);
    expect(row!.unread).toBe(false);
    expect(row!.accessibilityLabel).not.toContain('Unread');
  });

  it('collects only the unread ids to mark read', () => {
    expect(
      unreadIds([
        entry({ id: 'a' }),
        entry({ id: 'b', readAt: '2026-09-04T11:45:00.000Z' }),
        entry({ id: 'c' })
      ])
    ).toEqual(['a', 'c']);
  });

  it('gives every inbox kind a label', () => {
    expect(Object.values(NOTIFICATION_KIND_LABEL)).not.toContain(undefined);
    expect(NOTIFICATION_KIND_LABEL.system).toBe('TURFR');
  });
});

describe('age label', () => {
  it('counts up in units a reader can act on, without Intl', () => {
    expect(notificationAgeLabel('2026-09-04T11:59:30.000Z', NOW)).toBe('Just now');
    expect(notificationAgeLabel('2026-09-04T11:59:00.000Z', NOW)).toBe('1 minute ago');
    expect(notificationAgeLabel('2026-09-04T11:30:00.000Z', NOW)).toBe('30 minutes ago');
    expect(notificationAgeLabel('2026-09-04T11:00:00.000Z', NOW)).toBe('1 hour ago');
    expect(notificationAgeLabel('2026-09-04T02:00:00.000Z', NOW)).toBe('10 hours ago');
    expect(notificationAgeLabel('2026-09-03T02:00:00.000Z', NOW)).toBe('Yesterday');
    expect(notificationAgeLabel('2026-09-01T02:00:00.000Z', NOW)).toBe('3 days ago');
  });

  it('falls back to the Asia/Kolkata calendar date beyond a week', () => {
    expect(notificationAgeLabel('2026-08-20T20:00:00.000Z', NOW)).toBe('2026-08-21');
  });

  it('says nothing rather than NaN for an unparseable timestamp', () => {
    expect(notificationAgeLabel('not a date', NOW)).toBe('');
  });
});

describe('short age', () => {
  it('fits a list row, with a readable date beyond a week', () => {
    expect(notificationShortAge('2026-09-04T11:59:30.000Z', NOW)).toBe('Now');
    expect(notificationShortAge('2026-09-04T11:30:00.000Z', NOW)).toBe('30 min');
    expect(notificationShortAge('2026-09-04T02:00:00.000Z', NOW)).toBe('10 h');
    expect(notificationShortAge('2026-09-01T02:00:00.000Z', NOW)).toBe('3 d');
    expect(notificationShortAge('2026-08-20T20:00:00.000Z', NOW)).toBe('21 Aug');
    expect(notificationShortAge('not a date', NOW)).toBe('');
  });
});

describe('inbox layout', () => {
  const layout = (entries: InboxEntry[]) => inboxLayout(inboxRows(entries, NOW), NOW);

  it('groups by the India calendar day and leaves out empty days', () => {
    const { sections } = layout([
      entry({ id: 'a' }),
      // 00:30 in India on the 4th, still the 3rd in UTC.
      entry({ id: 'b', createdAt: '2026-09-03T19:00:00.000Z' }),
      entry({ id: 'c', createdAt: '2026-09-03T18:00:00.000Z' })
    ]);
    expect(sections.map((s) => [s.title, s.rows.map((r) => r.id)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']]
    ]);
  });

  it('counts an entry from a slow phone clock as today', () => {
    const { sections } = layout([entry({ createdAt: '2026-09-05T12:00:00.000Z' })]);
    expect(sections.map((s) => s.title)).toEqual(['Today']);
  });

  it('lifts out only the newest unread ground news, and lists it once', () => {
    const ground = { kind: 'territory_claim', title: 'Your claim held' } as const;
    const { hero, sections } = layout([
      entry({ id: 'other' }),
      entry({ id: 'old', ...ground, createdAt: '2026-09-04T09:00:00.000Z' }),
      entry({ id: 'new', ...ground, createdAt: '2026-09-04T11:00:00.000Z' })
    ]);
    expect(hero?.id).toBe('new');
    expect(sections.flatMap((s) => s.rows.map((r) => r.id))).toEqual(['other', 'old']);
  });

  it('has no dark card once ground news is read, or for a season summary', () => {
    expect(
      layout([
        entry({ id: 'a', kind: 'territory_claim', readAt: '2026-09-04T11:45:00.000Z' }),
        entry({ id: 'b', kind: 'territory_season' })
      ]).hero
    ).toBeUndefined();
  });
});

describe('deep-link target', () => {
  it('sends a challenge notice to the surface that lists challenges', () => {
    expect(notificationTarget(entry({ deepLink: 'runsphere://challenges/abc' }))).toBe(
      'challenges'
    );
    expect(
      notificationTarget(
        entry({ kind: 'challenge_finished', deepLink: 'runsphere://challenges/x' })
      )
    ).toBe('challenges');
  });

  it('sends a friend request to the friends screen even with no link stored', () => {
    expect(notificationTarget(entry({ kind: 'friend_request' }))).toBe('friends');
  });

  it('sends every link the catalogue mints to a tab that exists', () => {
    // The twelve types in `notification-catalogue.ts` write exactly these
    // prefixes. A link with nowhere to go is a button that does nothing.
    const links: readonly [string, NotificationTarget][] = [
      ['runsphere://turf/claim/abc', 'map'],
      ['runsphere://turf/season/2026-09', 'map'],
      ['runsphere://turf/leaderboard/week/2026-09-07', 'map'],
      ['runsphere://explore/quest/abc', 'quests'],
      ['runsphere://home/xp', 'home'],
      ['runsphere://home', 'home'],
      ['runsphere://challenges/abc', 'challenges'],
      ['runsphere://safety', 'safety']
    ];

    for (const [deepLink, target] of links) {
      expect(notificationTarget(entry({ deepLink }))).toBe(target);
      expect(NOTIFICATION_TARGET_TAB[target]).toBeTruthy();
      expect(NOTIFICATION_TARGET_LABEL[target]).toBeTruthy();
    }
  });

  it('routes each destination to its own surface rather than everything to one tab', () => {
    // What `App.tsx` used to do: anything that was not a friend request went
    // to Play, which would have opened Play for a carve notice.
    expect(NOTIFICATION_TARGET_TAB.map).toBe('Run');
    expect(NOTIFICATION_TARGET_TAB.friends).toBe('Social');
    expect(NOTIFICATION_TARGET_TAB.home).toBe('Home');
    // Challenges and quests open over Home, so the tab alone is not enough.
    expect(NOTIFICATION_TARGET_TAB.challenges).toBe('Home');
    expect(NOTIFICATION_TARGET_FOCUS.challenges).toBe('challenges');
    expect(NOTIFICATION_TARGET_TAB.quests).toBe('Home');
    expect(NOTIFICATION_TARGET_FOCUS.quests).toBe('quests');
    // A destination that is a tab must not also open a surface over it.
    expect(NOTIFICATION_TARGET_FOCUS.map).toBe('none');
    expect(NOTIFICATION_TARGET_FOCUS.friends).toBe('none');
    expect(NOTIFICATION_TARGET_FOCUS.home).toBe('none');
  });

  it('offers no navigation rather than a dead end for anything else', () => {
    expect(notificationTarget(entry({ kind: 'system' }))).toBeUndefined();
    expect(notificationTarget(entry({ kind: 'account' }))).toBeUndefined();
    expect(
      notificationTarget(entry({ kind: 'club_invite', deepLink: 'runsphere://clubs/1' }))
    ).toBeUndefined();
  });
});

describe('categories', () => {
  it('lists every switchable category except marketing consent', () => {
    expect(NOTIFICATION_CATEGORY_ORDER).not.toContain('marketing');
    for (const category of NOTIFICATION_CATEGORY_ORDER)
      expect(NOTIFICATION_CATEGORY_LABEL[category]).toBeTruthy();
  });

  it('gives every notification kind a label and a category', () => {
    // `screens.md` wants every type switchable; a kind with no label shows as
    // a blank chip, and one with no category cannot be switched at all.
    for (const kind of Object.keys(NOTIFICATION_KIND_LABEL) as NotificationKind[]) {
      expect(NOTIFICATION_KIND_LABEL[kind]).toBeTruthy();
      const category = NOTIFICATION_CATEGORY_BY_KIND[kind];
      // Clubs are held back for v1 (`launch-features.ts`), so their switch is too.
      // A category nothing sends yet has no switch either.
      if (category === 'clubs' || NOTIFICATION_CATEGORIES_WITHOUT_ALERTS.includes(category))
        expect(NOTIFICATION_CATEGORY_ORDER).not.toContain(category);
      else expect(NOTIFICATION_CATEGORY_ORDER).toContain(category);
    }
  });

  it('hides a switch only while every notice behind it has no producer', () => {
    // The catalogue lists what nothing sends yet. If a quest or streak notice
    // ships, this fails until its switch is back on the screen.
    const silent = new Set(Object.keys(NOTIFICATION_TYPES_WITHOUT_PRODUCERS));
    for (const [type, kind] of Object.entries(NOTIFICATION_KIND_BY_TYPE))
      if (NOTIFICATION_CATEGORIES_WITHOUT_ALERTS.includes(NOTIFICATION_CATEGORY_BY_KIND[kind]))
        expect(silent).toContain(type);
  });

  it('keeps the competitions switch, because the worker announces a closed one', () => {
    expect(NOTIFICATION_CATEGORY_ORDER).toContain('competitions');
    expect(NOTIFICATION_CATEGORY_HINT.competitions).toBeUndefined();
  });

  it('flips one category and leaves the rest alone', () => {
    const next = toggleCategory(preferences(), 'challenges');
    expect(next.categories.challenges).toBe(false);
    expect(next.categories.friends).toBe(true);
    expect(toggleCategory(next, 'challenges').categories.challenges).toBe(true);
  });
});

describe('quiet hours', () => {
  it('starts from a sensible evening window when switched on', () => {
    expect(setQuietHoursEnabled(preferences(), true).quietHours).toEqual(DEFAULT_QUIET_HOURS);
  });

  it('removes the window entirely when switched off, rather than storing a blank one', () => {
    const on = setQuietHoursEnabled(preferences(), true);
    expect('quietHours' in setQuietHoursEnabled(on, false)).toBe(false);
  });

  it('only accepts a 24-hour clock value', () => {
    const on = setQuietHoursEnabled(preferences(), true);
    expect(setQuietHoursEdge(on, 'start', '23:15').quietHours?.start).toBe('23:15');
    expect(setQuietHoursEdge(on, 'start', '24:00').quietHours?.start).toBe('22:00');
    expect(setQuietHoursEdge(on, 'end', '7am').quietHours?.end).toBe('07:00');
  });

  it('reads back the window, and Off when there is none', () => {
    expect(quietHoursSummary(preferences())).toBe('Off');
    expect(quietHoursSummary(setQuietHoursEnabled(preferences(), true))).toBe(
      '22:00 to 07:00 India time'
    );
  });
});

describe('daily cap', () => {
  it('accepts only the range the contract allows', () => {
    expect(parseDailyCap('1')).toBe(1);
    expect(parseDailyCap(' 25 ')).toBe(25);
    expect(parseDailyCap('200')).toBe(200);
    expect(parseDailyCap('0')).toBeUndefined();
    expect(parseDailyCap('201')).toBeUndefined();
    expect(parseDailyCap('')).toBeUndefined();
    expect(parseDailyCap('ten')).toBeUndefined();
  });
});

describe('saving preferences', () => {
  it('sends only what changed, so another device edit is not overwritten', () => {
    const saved = preferences();
    const edited = toggleCategory(saved, 'clubs');
    expect(preferencesDiff(saved, edited)).toEqual({ categories: edited.categories });
  });

  it('sends nothing when nothing changed', () => {
    const saved = preferences();
    expect(preferencesDiff(saved, preferences())).toEqual({});
    expect(hasPreferenceEdits(saved, preferences())).toBe(false);
  });

  it('carries a quiet-hours removal as an explicit null, not a dropped key', () => {
    const saved = setQuietHoursEnabled(preferences(), true);
    const edited = setQuietHoursEnabled(saved, false);
    expect(hasPreferenceEdits(saved, edited)).toBe(true);
    expect(preferencesDiff(saved, edited)).toEqual({ quietHours: null });
  });

  it('carries the push channel and the cap independently', () => {
    const saved = preferences();
    expect(preferencesDiff(saved, setPushEnabled(saved, false))).toEqual({
      channels: { push: false, email: false }
    });
    expect(preferencesDiff(saved, { ...saved, maxPerDay: 10 })).toEqual({ maxPerDay: 10 });
  });
});

describe('state and status', () => {
  it('is empty only with no entries', () => {
    expect(inboxState([])).toBe('empty');
    expect(inboxState([entry()])).toBe('ready');
  });

  it('maps transport failures the way every other screen does', () => {
    expect(notificationsErrorState(new AuthFailure('network'))).toBe('offline');
    expect(notificationsErrorState(new AuthFailure('configuration'))).toBe('configuration');
    expect(notificationsErrorState(new AuthFailure('invalid-credentials'))).toBe('session-expired');
    expect(notificationsErrorState(new Error('boom'))).toBe('error');
  });

  it('announces a notice first, then the unread count', () => {
    expect(notificationsStatusMessage('ready', 'Saved.', 4)).toBe('Saved.');
    expect(notificationsStatusMessage('ready', '', 1)).toBe('One unread notification.');
    expect(notificationsStatusMessage('ready', '', 3)).toBe('3 unread notifications.');
    expect(notificationsStatusMessage('ready', '', 0)).toBe('');
    expect(notificationsStatusMessage('offline', '', 0)).toContain('offline');
  });
});

describe('campaign email consent', () => {
  it('sets every switch the server requires, so yes means yes', () => {
    const consented = setMarketingConsent(preferences(), true);

    expect(consented.marketingConsent).toBe(true);
    expect(consented.categories.marketing).toBe(true);
    expect(consented.channels.email).toBe(true);
  });

  it('clears every switch when it is turned off, which is an unsubscribe', () => {
    const withdrawn = setMarketingConsent(
      preferences({
        marketingConsent: true,
        categories: { ...preferences().categories, marketing: true },
        channels: { push: true, email: true }
      }),
      false
    );

    expect(withdrawn.marketingConsent).toBe(false);
    expect(withdrawn.categories.marketing).toBe(false);
    expect(withdrawn.channels.email).toBe(false);
    // Push is somebody else's decision and is left where it was.
    expect(withdrawn.channels.push).toBe(true);
  });

  it('sends the consent change on its own when only it changed', () => {
    const saved = preferences();
    const edited = setMarketingConsent(saved, true);

    expect(preferencesDiff(saved, edited)).toEqual({
      marketingConsent: true,
      categories: edited.categories,
      channels: edited.channels
    });
  });

  it('says what consent covers, and that account messages are unaffected', () => {
    expect(MARKETING_CONSENT_HINT).toContain('Off by default');
    expect(MARKETING_CONSENT_HINT).toContain('any news email');
    expect(MARKETING_CONSENT_HINT).toContain('Account emails still arrive');
  });

  it('keeps consent when quiet hours are switched off', () => {
    const consented = setMarketingConsent(
      preferences({ quietHours: { start: '22:00', end: '07:00', timezone: 'Asia/Kolkata' } }),
      true
    );

    expect(setQuietHoursEnabled(consented, false).marketingConsent).toBe(true);
  });
});

describe('the unread badge', () => {
  it('names the count for a screen reader and stays silent when nothing is unread', () => {
    expect(unreadBadgeLabel(3)).toBe('Notifications, 3 unread');
    expect(unreadBadgeLabel(1)).toBe('Notifications, 1 unread');
    expect(unreadBadgeLabel(0)).toBeUndefined();
  });

  it('treats a nonsensical count as nothing unread rather than showing a marker', () => {
    expect(unreadBadgeLabel(-2)).toBeUndefined();
    expect(unreadBadgeLabel(Number.NaN)).toBeUndefined();
  });
});
