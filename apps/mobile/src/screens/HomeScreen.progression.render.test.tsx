import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { darkTokens } from '@runsphere/ui';
import type {
  Profile,
  ProgressionSummary,
  TerritoryClaimSummary,
  WeeklyGoalResponse
} from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { glassFor } from '../theme/glass.js';
import { ApiFailure } from '../api-client.js';

const appStateListeners = vi.hoisted(() => new Set<(state: string) => void>());

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    AppState: {
      addEventListener: (_event: string, listener: (state: string) => void) => {
        appStateListeners.add(listener);
        return { remove: () => appStateListeners.delete(listener) };
      }
    },
    // Tour targets (M9 9.22) listen for rotation and the keyboard.
    Dimensions: { addEventListener: () => ({ remove: () => undefined }) },
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Image: native('Image'),
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    View: native('View')
  };
});
vi.mock('../maps/MapPicture', () => ({ MapPicture: () => null }));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock());

const { HomeScreen } = await import('./HomeScreen.js');

const goal: WeeklyGoalResponse = {
  weekStartsOn: '2026-08-31',
  activeMinutes: { goal: 150, actual: 40 },
  distanceMeters: { goal: 20_000, actual: 3_200 }
};

/** No configured targets: `actual` is still real, a goal-relative card is not. */
const goalWithoutTargets: WeeklyGoalResponse = {
  weekStartsOn: '2026-08-31',
  activeMinutes: { actual: 40 },
  distanceMeters: { actual: 3_200 }
};

const summary: ProgressionSummary = {
  totalXp: 1240,
  questsCompleted: 0,
  achievements: [],
  weeklyConsistency: {
    periodStart: '2026-08-31',
    activeDays: 3,
    activeDates: ['2026-08-31', '2026-09-01', '2026-09-03'],
    cappedActiveMinutes: 182,
    goalActiveDays: 5,
    current: true
  },
  level: { level: 4, xpInLevel: 90, nextLevelAt: 1400 }
};

const profile: Profile = {
  id: '00000000-0000-4000-8000-000000000001',
  displayName: 'Maya Chen',
  cosmetic: { avatarKey: 'loop-1', tier: 'Trailkeeper' },
  activityVisibility: 'private'
};

const inboxEntry = (id: string, readAt?: string) => ({
  id,
  kind: 'challenge_finished' as const,
  title: 'Challenge scored',
  body: 'Your window closed.',
  createdAt: '2026-09-01T06:00:00Z',
  ...(readAt ? { readAt } : {})
});

const stubApi = (overrides: {
  goal?: () => Promise<WeeklyGoalResponse>;
  progression?: () => Promise<ProgressionSummary>;
  profile?: () => Promise<Profile>;
  inbox?: () => Promise<unknown>;
}): MobileApiClient =>
  ({
    getWeeklyGoal: overrides.goal ?? (() => Promise.resolve(goal)),
    getPrivacySettings: () => Promise.resolve({ reviewed: true }),
    listQuests: () => Promise.resolve([]),
    getTerritoryClaimSummary: () =>
      Promise.resolve({ claimCount: 2, totalAreaSqm: 12000, lostCount: 0 }),
    getProgressionSummary: overrides.progression ?? (() => Promise.resolve(summary)),
    getProfile: overrides.profile ?? (() => Promise.resolve(profile)),
    getNotificationInbox: overrides.inbox ?? (() => Promise.resolve([]))
  }) as unknown as MobileApiClient;

const renderHome = async (
  api: MobileApiClient,
  onOpenClaim?: (runId: string) => void,
  onStart: () => void = () => undefined,
  onOpenGoals: () => void = () => undefined,
  onOpenChallenges: () => void = () => undefined
): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <HomeScreen
        api={api}
        {...(onOpenClaim ? { onOpenClaim } : {})}
        onStart={onStart}
        onOpenFriends={() => undefined}
        onSelectQuest={() => undefined}
        onOpenGoals={onOpenGoals}
        onOpenChallenges={onOpenChallenges}
        onOpenQuests={() => undefined}
        onOpenMap={() => undefined}
        onOpenNotifications={() => undefined}
        onOpenProfile={() => undefined}
        onSessionExpired={() => undefined}
      />
    );
  });
  await act(async () => undefined);
  return renderer;
};

const renderedText = (renderer: ReactTestRenderer): string =>
  renderer.root
    .findAllByType('Text' as React.ElementType)
    .flatMap((node) => node.children.filter((child): child is string => typeof child === 'string'))
    .join(' | ');

/**
 * The `react-native` mock renders each primitive as a same-named host element,
 * so every match would otherwise be counted twice: once for the mock component
 * instance and once for the host element it creates.
 */
const hostsMatching = (
  renderer: ReactTestRenderer,
  predicate: (props: Record<string, unknown>) => boolean
) =>
  renderer.root.findAll(
    (node) => typeof node.type === 'string' && predicate(node.props as Record<string, unknown>),
    { deep: true }
  );

const flatStyles = (style: unknown): Record<string, unknown>[] =>
  (Array.isArray(style) ? style : [style]).filter(
    (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
  );

/** React Native flattens a style array left to right, so a later entry wins. */
const resolvedStyle = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...flatStyles(style)) as Record<string, unknown>;

describe('Home dashboard renders', () => {
  it('greets the runner by first name, with their initials', async () => {
    const text = renderedText(await renderHome(stubApi({})));
    expect(text).toContain('Hi, Maya');
    expect(text).not.toContain('Chen');
    expect(text).toContain('MC');
  });

  it('reports the served Turf points and weekly figures', async () => {
    const renderer = await renderHome(stubApi({}));
    const text = renderedText(renderer);
    // The heading is a drawing, so the card says the words.
    expect(
      hostsMatching(
        renderer,
        (props) => props['accessibilityLabel'] === '120 Turf points, this season. Loops 2. View map'
      )
    ).toHaveLength(1);
    expect(text).toContain('120');
    expect(text).toContain('this season');
    expect(text).toContain('3.2');
    expect(text).toContain('Time');

    // Figures the product does not measure never reach the grid.
    for (const absent of ['CALORIES', 'kcal', 'Day Streak', 'ZONES CAPTURED'])
      expect(text).not.toContain(absent);
  });

  it('marks the active days and reads them out once', async () => {
    const renderer = await renderHome(stubApi({}));
    expect(
      hostsMatching(renderer, (props) => props['accessibilityLabel'] === 'Days, 3 of 5')
    ).toHaveLength(1);

    const rows = hostsMatching(
      renderer,
      (props) =>
        props['accessibilityLabel'] === '3 of 7 days active this week: Monday, Tuesday, Thursday.'
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.props['accessible']).toBe(true);

    const dots = rows[0]!
      .findAll((node) => (node.type as unknown) === 'View')
      .map((node) => resolvedStyle(node.props['style']))
      .filter((style) => style['width'] === 8);
    expect(dots).toHaveLength(7);
    const fills = dots.map((style) => style['backgroundColor']);
    expect(fills.map((fill) => fill === glassFor('dark', 'lime').measure.ran)).toEqual([
      true,
      true,
      false,
      true,
      false,
      false,
      false
    ]);
    // An inactive day is neutral, never an error or a warning (ADR-0005).
    expect(fills).not.toContain(darkTokens.status.error);
    expect(fills).not.toContain(darkTokens.status.warning);
  });

  it('names no weekday when an older server sends only a count', async () => {
    const count = { ...summary.weeklyConsistency! };
    delete count.activeDates;
    const renderer = await renderHome(
      stubApi({ progression: () => Promise.resolve({ ...summary, weeklyConsistency: count }) })
    );
    expect(
      hostsMatching(
        renderer,
        (props) => props['accessibilityLabel'] === '3 of 7 days active this week.'
      )
    ).toHaveLength(1);
  });

  it('shows the weekly goal as a ring with a real value', async () => {
    const renderer = await renderHome(stubApi({}));
    const bars = hostsMatching(
      renderer,
      (props) => props['accessibilityLabel'] === 'Weekly goal progress'
    );
    expect(bars).toHaveLength(1);
    expect(bars[0]?.props['accessibilityValue']).toMatchObject({ min: 0, max: 100 });
  });

  it('opens weekly goals from the goal, and challenges from Up next', async () => {
    const onOpenGoals = vi.fn();
    const onOpenChallenges = vi.fn();
    const api = {
      ...stubApi({}),
      listChallenges: async () => [
        {
          id: 'invite',
          mode: 'active_minutes',
          lengthDays: 3,
          status: 'invited',
          role: 'opponent',
          opponent: { ...profile, displayName: 'Arjun' }
        }
      ]
    } as unknown as MobileApiClient;
    const renderer = await renderHome(api, undefined, undefined, onOpenGoals, onOpenChallenges);
    const press = async (label: string) => {
      const [button] = hostsMatching(
        renderer,
        (props) =>
          typeof props['onPress'] === 'function' &&
          String(props['accessibilityLabel'] ?? '').startsWith(label)
      );
      expect(button, label).toBeDefined();
      await act(async () => (button!.props['onPress'] as () => void)());
    };

    await press("This week's goal.");
    expect(onOpenGoals).toHaveBeenCalledOnce();
    expect(onOpenChallenges).not.toHaveBeenCalled();

    await press('Arjun challenged you');
    expect(onOpenChallenges).toHaveBeenCalledOnce();
    expect(onOpenGoals).toHaveBeenCalledOnce();
  });

  it('offers no progress card and no goal-relative claim when no target is configured', async () => {
    const renderer = await renderHome(stubApi({ goal: () => Promise.resolve(goalWithoutTargets) }));
    const text = renderedText(renderer);
    expect(text).not.toContain('Set weekly goal');
    expect(text).not.toContain('40 min of');
    expect(
      hostsMatching(renderer, (props) => props['accessibilityLabel'] === 'Weekly goal progress')
    ).toHaveLength(0);
  });

  it('omits the XP badge and the meter for a 503 rather than inventing a total', async () => {
    const renderer = await renderHome(
      stubApi({ progression: () => Promise.reject(new ApiFailure(503, 'unavailable')) })
    );
    const text = renderedText(renderer);
    expect(text).not.toMatch(/\d\sXP/);
    expect(text).not.toContain('Active days');
    expect(text).not.toContain('1,240');
  });

  it('never renders a non-numeric bar width', async () => {
    const renderer = await renderHome(stubApi({}));
    const widths = renderer.root
      .findAllByType('View' as React.ElementType)
      .flatMap((node) => flatStyles(node.props['style']))
      .map((entry) => entry['width'])
      .filter((width): width is string => typeof width === 'string');
    expect(widths.some((width) => width.includes('NaN') || width.includes('undefined'))).toBe(
      false
    );
  });

  it('keeps the dashboard readable when the account has no profile yet', async () => {
    const renderer = await renderHome(
      stubApi({ profile: () => Promise.reject(new ApiFailure(404, 'no profile')) })
    );
    const text = renderedText(renderer);
    expect(text).toContain('This week');
    expect(text).not.toContain('Maya Chen');
  });

  describe('with nothing run', () => {
    const zeros = {
      goal: () =>
        Promise.resolve({
          weekStartsOn: '2026-08-31',
          activeMinutes: { actual: 0 },
          distanceMeters: { actual: 0 }
        }),
      progression: () =>
        Promise.resolve({
          ...summary,
          weeklyConsistency: { ...summary.weeklyConsistency!, activeDays: 0, activeDates: [] }
        })
    };
    const withRuns = (getRunLog: () => Promise<unknown>) =>
      ({
        ...stubApi(zeros),
        getTerritoryClaimSummary: async () => ({ claimCount: 0, totalAreaSqm: 0, lostCount: 0 }),
        getRunLog
      }) as unknown as MobileApiClient;

    it('invites a new runner to a first run instead of showing zeros', async () => {
      const onStart = vi.fn();
      const renderer = await renderHome(
        withRuns(async () => ({ data: [] })),
        undefined,
        onStart
      );
      const text = renderedText(renderer);
      expect(text).toContain('Your first run starts here');
      expect(text).toContain('Claim your first loop');
      expect(text.split(' | ')).not.toContain('0');
      expect(text).not.toContain('0.0');
      const [start] = hostsMatching(
        renderer,
        (props) => props['accessibilityLabel'] === 'Start your first run'
      );
      await act(async () => (start?.props['onPress'] as () => void)());
      expect(onStart).toHaveBeenCalledOnce();
    });

    it('never calls it a first run for someone who has run, or when it can’t tell', async () => {
      for (const log of [
        async () => ({ data: [{ route: null, result: {} }] }),
        () => Promise.reject(new ApiFailure(503, 'unavailable'))
      ]) {
        const text = renderedText(await renderHome(withRuns(log)));
        expect(text).toContain('A fresh week');
        expect(text).toContain('No ground yet this month');
        expect(text).not.toContain('first');
      }
      const waiting = renderedText(await renderHome(withRuns(() => new Promise(() => undefined))));
      expect(waiting).toContain('This week');
      expect(waiting).not.toContain('A fresh week');
    });
  });

  it('adds rank, challenges and friends only when they answer', async () => {
    const bare = renderedText(await renderHome(stubApi({})));
    for (const absent of ['in Mumbai', 'Up next', 'Friends this week', 'To win back'])
      expect(bare).not.toContain(absent);

    const row = (rank: number, displayName: string, isSelf = false) => ({
      rank,
      isSelf,
      cappedActiveMinutes: 200 - rank * 10,
      profile: { ...profile, id: `runner-${rank}`, displayName }
    });
    const api = {
      ...stubApi({}),
      getTerritoryLeaderboard: async () => ({
        scopeKey: 'Mumbai',
        entries: [{ rank: 12, isSelf: true }]
      }),
      listChallenges: async () => [
        {
          id: 'invite',
          mode: 'active_minutes',
          lengthDays: 3,
          status: 'invited',
          role: 'opponent',
          opponent: { ...profile, displayName: 'Arjun' }
        }
      ],
      getFriendStandings: async () => ({
        entries: [row(1, 'Zara'), row(2, 'Dev'), row(3, 'Isha'), row(4, 'Maya', true)]
      })
    } as unknown as MobileApiClient;
    const text = renderedText(await renderHome(api));
    expect(text).toContain('#12 in Mumbai');
    expect(text).toContain('Arjun challenged you');
    // Third place gives way to the runner's own row.
    expect(text).toContain('Dev');
    expect(text).not.toContain('Isha');
    expect(text).toContain('You');
  });

  it('offers a ready Turf run and sends its id to the claim flow', async () => {
    const onOpenClaim = vi.fn();
    const api = {
      ...stubApi({}),
      listActivities: async () => [
        { id: 'free-run', status: 'derived', runMode: 'free' },
        { id: 'completed-loop', status: 'derived', runMode: 'turf' }
      ]
    } as unknown as MobileApiClient;
    const renderer = await renderHome(api, onOpenClaim);
    const [action] = hostsMatching(
      renderer,
      (props) => props['accessibilityLabel'] === 'Claim your loop'
    );
    expect(renderedText(renderer)).toContain('Claim your loop');
    await act(async () => (action?.props['onPress'] as () => void)());
    expect(onOpenClaim).toHaveBeenCalledWith('completed-loop');
  });
});

describe('keeping Home up to date', () => {
  beforeEach(() => {
    appStateListeners.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A first Turf run: every read is empty until `finish()`, then has the run in it. */
  const firstRun = () => {
    let done = false;
    const reads = {
      clearDashboardReads: vi.fn(),
      listActivities: vi.fn(async (): Promise<unknown> => [
        { id: 'first-loop', status: done ? 'derived' : 'validating', runMode: 'turf' }
      ]),
      getWeeklyGoal: vi.fn(async (): Promise<WeeklyGoalResponse> =>
        done
          ? goal
          : {
              ...goal,
              activeMinutes: { goal: 150, actual: 0 },
              distanceMeters: { goal: 20_000, actual: 0 }
            }
      ),
      getProgressionSummary: vi.fn(async () =>
        done
          ? summary
          : {
              ...summary,
              weeklyConsistency: { ...summary.weeklyConsistency!, activeDays: 0, activeDates: [] }
            }
      ),
      getTerritoryClaimSummary: vi.fn(async () => ({
        claimCount: done ? 1 : 0,
        totalAreaSqm: done ? 12000 : 0,
        lostCount: 0
      })),
      listQuests: vi.fn(async () => []),
      getRunLog: vi.fn(async () => ({ data: done ? [{ route: null, result: {} }] : [] })),
      getTerritoryLeaderboard: vi.fn(async () => ({
        scopeKey: 'Mumbai',
        entries: done ? [{ rank: 12, isSelf: true }] : []
      })),
      listChallenges: vi.fn(async () => []),
      getFriendStandings: vi.fn(async () => ({ entries: [] }))
    };
    return {
      reads,
      api: { ...stubApi({}), ...reads } as unknown as MobileApiClient,
      finish: () => {
        done = true;
      }
    };
  };

  const dashboardReads = [
    'getWeeklyGoal',
    'getProgressionSummary',
    'getTerritoryClaimSummary',
    'listQuests',
    'getRunLog',
    'getTerritoryLeaderboard',
    'listChallenges',
    'getFriendStandings'
  ] as const;
  const expectLoads = (reads: ReturnType<typeof firstRun>['reads'], times: number) => {
    for (const name of dashboardReads) expect(reads[name], name).toHaveBeenCalledTimes(times);
    expect(reads.clearDashboardReads).toHaveBeenCalledTimes(times - 1);
  };

  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
    await act(async () => undefined);
  };
  const moveTo = async (state: string) => {
    await act(async () => appStateListeners.forEach((listener) => listener(state)));
    await act(async () => undefined);
  };

  it('fills in once when a first run finishes being checked', async () => {
    const { api, reads, finish } = firstRun();
    const renderer = await renderHome(api, () => undefined);
    const before = renderedText(renderer);
    expect(before).not.toContain('Your first run starts here');
    expect(before).not.toContain('Claim your loop');
    expectLoads(reads, 1);

    finish();
    await advance(15_000);
    const after = renderedText(renderer);
    expect(after).toContain('Claim your loop');
    expect(after).not.toContain('Your first run starts here');
    expect(after).toContain('3.2');
    expect(after).toContain('#12 in Mumbai');
    expectLoads(reads, 2);

    await advance(60_000);
    expect(reads.listActivities).toHaveBeenCalledTimes(2);
    expectLoads(reads, 2);
  });

  it('waits for the run list before calling it a first run', async () => {
    const { api, reads } = firstRun();
    let answer!: (runs: unknown) => void;
    reads.listActivities.mockImplementationOnce(
      () =>
        new Promise<unknown>((resolve) => {
          answer = resolve;
        })
    );
    const renderer = await renderHome(api, () => undefined);
    expect(renderedText(renderer)).not.toContain('Your first run starts here');
    await act(async () => answer([]));
    expect(renderedText(renderer)).toContain('Your first run starts here');
  });

  it('catches a run that finished while another tab was open', async () => {
    const { api, reads, finish } = firstRun();
    const first = await renderHome(api, () => undefined);
    await act(async () => first.unmount());
    finish();
    const renderer = await renderHome(api, () => undefined);
    expect(renderedText(renderer)).toContain('Claim your loop');
    expect(reads.clearDashboardReads).toHaveBeenCalledOnce();
  });

  it('reloads everything once in the foreground and keeps what is shown meanwhile', async () => {
    const { api, reads, finish } = firstRun();
    finish();
    const renderer = await renderHome(api, () => undefined);
    let answer!: (next: WeeklyGoalResponse) => void;
    reads.getWeeklyGoal.mockImplementationOnce(
      () =>
        new Promise<WeeklyGoalResponse>((resolve) => {
          answer = resolve;
        })
    );
    await moveTo('background');
    expectLoads(reads, 1);
    await moveTo('active');
    expectLoads(reads, 2);
    expect(renderedText(renderer)).toContain('3.2');

    await act(async () => answer({ ...goal, distanceMeters: { goal: 20_000, actual: 4_700 } }));
    expect(renderedText(renderer)).toContain('4.7');
  });

  it('ignores an answer from before the latest refresh', async () => {
    const { api, reads, finish } = firstRun();
    finish();
    let answerOld!: (next: WeeklyGoalResponse) => void;
    reads.getWeeklyGoal.mockImplementationOnce(
      () =>
        new Promise<WeeklyGoalResponse>((resolve) => {
          answerOld = resolve;
        })
    );
    const renderer = await renderHome(api, () => undefined);
    await moveTo('active');
    await act(async () => answerOld({ ...goal, distanceMeters: { goal: 20_000, actual: 9_900 } }));
    const text = renderedText(renderer);
    expect(text).toContain('3.2');
    expect(text).not.toContain('9.9');
  });

  describe('the Turf map', () => {
    const holding: TerritoryClaimSummary = {
      claimCount: 1,
      totalAreaSqm: 12000,
      lostCount: 0,
      homeBounds: { west: 10, south: 20, east: 11, north: 21 }
    };
    const none: TerritoryClaimSummary = { claimCount: 0, totalAreaSqm: 0, lostCount: 1 };
    const mine = (id: string) => ({
      claims: [{ id, owner: { isSelf: true }, areaSqm: 12000, boundary: [[10, 20]] }]
    });
    const turfHome = (first: TerritoryClaimSummary) => {
      const { api, reads, finish } = firstRun();
      finish();
      const getTerritoryClaimSummary = vi.fn(async () => first);
      const getTerritoryClaims = vi.fn(async (): Promise<unknown> => mine('held'));
      return {
        reads,
        getTerritoryClaimSummary,
        getTerritoryClaims,
        api: {
          ...api,
          getTerritoryClaimSummary,
          getTerritoryClaims
        } as unknown as MobileApiClient
      };
    };
    const mapId = (renderer: ReactTestRenderer) =>
      renderer.root
        .findAll((node) => String(node.props['id'] ?? '').startsWith('turf:'))
        .map((node) => String(node.props['id']).split(':')[1])
        .join();

    it('asks around the held ground, and again on each refresh', async () => {
      const { api, reads, getTerritoryClaimSummary, getTerritoryClaims } = turfHome(holding);
      const renderer = await renderHome(api, () => undefined);
      expect(mapId(renderer)).toBe('held');
      expect(getTerritoryClaimSummary).toHaveBeenCalledOnce();
      expect(getTerritoryClaims).toHaveBeenCalledExactlyOnceWith(
        { west: 9.997, south: 19.997, east: 11.003, north: 21.003 },
        false
      );
      expect(reads.getRunLog).toHaveBeenCalledWith(undefined, 1);

      getTerritoryClaimSummary.mockResolvedValueOnce({ ...holding });
      getTerritoryClaims.mockResolvedValueOnce(mine('newer'));
      await moveTo('active');
      expect(mapId(renderer)).toBe('newer');
      expect(getTerritoryClaimSummary).toHaveBeenCalledTimes(2);
      expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
    });

    it('drops the map once no ground is held, even if an older answer lands late', async () => {
      const { api, getTerritoryClaimSummary, getTerritoryClaims } = turfHome(holding);
      const renderer = await renderHome(api, () => undefined);
      expect(mapId(renderer)).toBe('held');

      let answerLate!: (map: unknown) => void;
      getTerritoryClaimSummary.mockResolvedValueOnce({ ...holding });
      getTerritoryClaims.mockImplementationOnce(
        () =>
          new Promise<unknown>((resolve) => {
            answerLate = resolve;
          })
      );
      await moveTo('active');
      getTerritoryClaimSummary.mockResolvedValueOnce(none);
      await moveTo('active');
      expect(mapId(renderer)).toBe('undefined');

      await act(async () => answerLate(mine('late')));
      expect(mapId(renderer)).toBe('undefined');
      expect(getTerritoryClaims).toHaveBeenCalledTimes(2);
    });

    it('never looks for ground from past runs when none is held', async () => {
      const { api, getTerritoryClaims } = turfHome(none);
      const renderer = await renderHome(api, () => undefined);
      expect(mapId(renderer)).toBe('undefined');
      expect(getTerritoryClaims).not.toHaveBeenCalled();
    });
  });

  it('reloads everything together from Try again', async () => {
    const { api, reads, finish } = firstRun();
    finish();
    reads.getWeeklyGoal.mockRejectedValueOnce(new ApiFailure(500, 'failed'));
    const renderer = await renderHome(api, () => undefined);
    expect(renderedText(renderer)).toContain('Weekly progress is unavailable.');
    const [retry] = hostsMatching(renderer, (props) => props['accessibilityLabel'] === 'Try again');
    await act(async () => (retry?.props['onPress'] as () => void)());
    await act(async () => undefined);
    const text = renderedText(renderer);
    expect(text).not.toContain('Weekly progress is unavailable.');
    expect(text).toContain('3.2');
    expectLoads(reads, 2);
  });
});

describe('the notifications bell', () => {
  it('marks the bell and names the count once the inbox reports unread notices', async () => {
    const renderer = await renderHome(
      stubApi({
        inbox: () =>
          Promise.resolve([
            inboxEntry('a'),
            inboxEntry('b'),
            inboxEntry('c', '2026-09-02T06:00:00Z')
          ])
      })
    );
    // Two unread of three: the read one must not be counted.
    const [bell] = hostsMatching(
      renderer,
      (props) => props['accessibilityLabel'] === 'Notifications, 2 unread'
    );
    expect(bell).toBeDefined();
  });

  it('shows a plain bell with no marker when nothing is unread', async () => {
    const renderer = await renderHome(
      stubApi({ inbox: () => Promise.resolve([inboxEntry('a', '2026-09-02T06:00:00Z')]) })
    );
    expect(
      hostsMatching(renderer, (props) => props['accessibilityLabel'] === 'Notifications')
    ).toHaveLength(1);
    expect(
      hostsMatching(renderer, (props) =>
        String(props['accessibilityLabel'] ?? '').includes('unread')
      )
    ).toHaveLength(0);
  });

  it('never invents a marker when the inbox cannot be read', async () => {
    const renderer = await renderHome(
      stubApi({ inbox: () => Promise.reject(new ApiFailure(503, 'unavailable')) })
    );
    expect(
      hostsMatching(renderer, (props) => props['accessibilityLabel'] === 'Notifications')
    ).toHaveLength(1);
  });
});
