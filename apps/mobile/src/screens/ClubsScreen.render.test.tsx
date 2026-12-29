import React from 'react';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type {
  Club,
  ClubBoardResponse,
  ClubChallengeStandingsResponse,
  ClubChallengeSummary,
  ClubMember,
  ClubRelaySummary,
  ClubRole
} from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { ApiFailure } from '../api-client.js';

const ME = '00000000-0000-4000-8000-00000000000a';
const RAVI = '00000000-0000-4000-8000-00000000000b';
const CLUB = '00000000-0000-4000-8000-0000000000c1';

const alerts = vi.hoisted(() => ({
  last: undefined as { text: string; onPress?: () => void }[] | undefined
}));
/** Taps the dialog's send button. */
const confirmReport = () =>
  act(async () => alerts.last?.find(({ text }) => text === 'Send report')?.onPress?.());

vi.mock('react-native', async () => {
  const React = await import('react');
  const native =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(name as React.ElementType, props, children as React.ReactNode);
  return {
    Alert: {
      alert: (_title: string, _message: string, buttons: typeof alerts.last) => {
        alerts.last = buttons;
      }
    },
    Platform: { OS: 'android' },
    Pressable: native('Pressable'),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: native('Text'),
    TextInput: native('TextInput'),
    View: native('View')
  };
});
vi.mock('../components/styles', () => ({
  useAppStyles: () => new Proxy({}, { get: () => ({}) })
}));
vi.mock('../theme/theme', async () => (await import('../theme/theme-mock.js')).themeMock('light'));

const { ClubsScreen } = await import('./ClubsScreen.js');

const club = (overrides: Partial<Club> = {}): Club => ({
  id: CLUB,
  name: 'Morning Movers',
  role: 'member',
  memberCount: 3,
  inviteCode: 'ABCDEFGHJK',
  ...overrides
});

const member = (accountId: string, role: ClubRole, displayName: string): ClubMember => ({
  profile: {
    id: accountId,
    displayName,
    cosmetic: { avatarKey: 'loop-1' },
    activityVisibility: 'private'
  },
  role,
  joinedAt: '2026-09-01T10:00:00.000Z'
});

const relay = (overrides: Partial<ClubRelaySummary> = {}): ClubRelaySummary => ({
  id: 'relay-1',
  periodStart: '2026-08-31',
  periodEnd: '2026-09-07',
  targetUnits: 600,
  totalUnits: 450,
  myUnits: 75,
  contributorCount: 3,
  progressPercent: 75,
  goalMet: false,
  current: true,
  ruleVersion: 1,
  ...overrides
});

const boardEntry = (accountId: string, displayName: string, rank: number, minutes: number) => ({
  profile: {
    id: accountId,
    displayName,
    cosmetic: { avatarKey: 'loop-1' as const },
    activityVisibility: 'private' as const
  },
  rank,
  cappedActiveMinutes: minutes,
  isSelf: accountId === ME
});

const board = (overrides: Partial<ClubBoardResponse> = {}): ClubBoardResponse => ({
  clubId: CLUB,
  periodStart: '2026-08-31',
  periodEnd: '2026-09-07',
  participating: true,
  ruleVersion: '4',
  entries: [boardEntry(RAVI, 'Ravi', 1, 200), boardEntry(ME, 'Maya', 2, 120)],
  ...overrides
});

const CHALLENGE = '00000000-0000-4000-8000-0000000000d1';

const challenge = (overrides: Partial<ClubChallengeSummary> = {}): ClubChallengeSummary => ({
  id: CHALLENGE,
  clubId: CLUB,
  mode: 'active_minutes',
  lengthDays: 7,
  status: 'active',
  periodStart: '2026-08-31',
  periodEnd: '2026-09-07',
  participantCount: 3,
  joined: true,
  ruleVersion: 1,
  createdAt: '2026-08-31T04:00:00.000Z',
  ...overrides
});

const standings = (
  overrides: Partial<ClubChallengeStandingsResponse> = {}
): ClubChallengeStandingsResponse => ({
  challenge: challenge(),
  final: false,
  entries: [
    { profile: boardEntry(RAVI, 'Ravi', 1, 200).profile, rank: 1, score: 200, isSelf: false },
    { profile: boardEntry(ME, 'Maya', 2, 120).profile, rank: 2, score: 120, isSelf: true }
  ],
  ...overrides
});

const stubApi = (
  overrides: {
    clubs?: Club[];
    members?: ClubMember[];
    relays?: ClubRelaySummary[];
    board?: ClubBoardResponse;
    challenges?: ClubChallengeSummary[];
    standings?: ClubChallengeStandingsResponse;
    openChallenge?: () => Promise<ClubChallengeSummary>;
    joinChallenge?: () => Promise<ClubChallengeSummary>;
    cancelChallenge?: () => Promise<ClubChallengeSummary>;
    join?: () => Promise<Club>;
    create?: () => Promise<Club>;
    leave?: () => Promise<void>;
    setTarget?: () => Promise<ClubRelaySummary>;
    setBoardParticipation?: (participating: boolean) => Promise<boolean>;
  } = {}
) =>
  ({
    listClubs: vi.fn(async () => overrides.clubs ?? []),
    listClubMembers: vi.fn(async () => overrides.members ?? []),
    listClubRelays: vi.fn(async () => overrides.relays ?? []),
    getClubBoard: vi.fn(async () => overrides.board ?? board()),
    listClubChallenges: vi.fn(async () => overrides.challenges ?? []),
    getClubChallengeStandings: vi.fn(async () => overrides.standings ?? standings()),
    openClubChallenge: vi.fn(overrides.openChallenge ?? (async () => challenge())),
    setClubChallengeParticipation: vi.fn(overrides.joinChallenge ?? (async () => challenge())),
    cancelClubChallenge: vi.fn(
      overrides.cancelChallenge ?? (async () => challenge({ status: 'cancelled' }))
    ),
    setClubBoardParticipation: vi.fn(
      overrides.setBoardParticipation ?? (async (participating: boolean) => participating)
    ),
    setClubRelayTarget: vi.fn(overrides.setTarget ?? (async () => relay())),
    joinClub: vi.fn(overrides.join ?? (async () => club())),
    createClub: vi.fn(overrides.create ?? (async () => club({ role: 'owner', memberCount: 1 }))),
    leaveClub: vi.fn(overrides.leave ?? (async () => undefined)),
    removeClubMember: vi.fn(async () => undefined),
    setClubMemberRole: vi.fn(async () => member(RAVI, 'admin', 'Ravi')),
    archiveClub: vi.fn(async () => club({ archivedAt: '2026-09-04T10:00:00.000Z' })),
    fileReport: vi.fn(async () => ({ received: true, message: 'Thanks.' }))
  }) as unknown as MobileApiClient & Record<string, ReturnType<typeof vi.fn>>;

const render = async (api: MobileApiClient): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ClubsScreen
        onBack={() => undefined}
        api={api}
        accountId={ME}
        onSessionExpired={() => undefined}
      />
    );
  });
  await act(async () => undefined);
  return renderer;
};

const text = (renderer: ReactTestRenderer): string =>
  renderer.root
    .findAllByType('Text' as React.ElementType)
    .flatMap((node) => node.children.filter((child): child is string => typeof child === 'string'))
    .join(' | ');

const byLabel = (renderer: ReactTestRenderer, predicate: (label: string) => boolean) =>
  renderer.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      predicate(String((node.props as Record<string, unknown>)['accessibilityLabel'] ?? ''))
  );

const press = async (renderer: ReactTestRenderer, label: string) => {
  const control = byLabel(renderer, (found) => found === label)[0]!;
  await act(async () => (control.props as { onPress: () => void }).onPress());
};

const openClub = async (renderer: ReactTestRenderer) => {
  const row = byLabel(renderer, (label) => label.includes('Open club'))[0]!;
  await act(async () => (row.props as { onPress: () => void }).onPress());
  await act(async () => undefined);
};

describe('clubs', () => {
  it('offers invite codes without a directory', async () => {
    const renderer = await render(stubApi());
    const rendered = text(renderer);

    expect(rendered).toContain('Anyone with your invite code can join');
    expect(rendered).not.toMatch(/nearby|discover|popular|browse/i);
  });

  it('offers both actions directly when the club list is empty', async () => {
    const renderer = await render(stubApi());
    expect(text(renderer)).toContain('Join with a code');
    expect(text(renderer)).toContain('Start a club');
    expect(text(renderer)).not.toContain('coming later');
  });

  it('joins with a code and reports which club was joined', async () => {
    const api = stubApi();
    const renderer = await render(api);
    const field = renderer.root.findAllByType('TextInput' as React.ElementType)[0]!;

    await act(async () =>
      (field.props as { onChangeText: (v: string) => void }).onChangeText('abcdefghjk')
    );
    await press(renderer, 'Join club');

    expect(api.joinClub).toHaveBeenCalledWith('abcdefghjk');
    expect(text(renderer)).toContain('You joined Morning Movers.');
  });

  it('treats an unknown code and an archived club the same way', async () => {
    const api = stubApi({
      join: async () => {
        throw new ApiFailure(404, 'Club not found');
      }
    });
    const renderer = await render(api);
    const field = renderer.root.findAllByType('TextInput' as React.ElementType)[0]!;

    await act(async () =>
      (field.props as { onChangeText: (v: string) => void }).onChangeText('ZZZZZZZZZZ')
    );
    await press(renderer, 'Join club');

    expect(text(renderer)).toContain('No club matches that code');
  });

  it('creates a club and shows the code the server generated', async () => {
    const api = stubApi();
    const renderer = await render(api);
    const nameField = renderer.root.findAllByType('TextInput' as React.ElementType)[1]!;

    await act(async () =>
      (nameField.props as { onChangeText: (v: string) => void }).onChangeText('  Morning  Movers ')
    );
    await press(renderer, 'Create club');

    expect(api.createClub).toHaveBeenCalledWith('Morning Movers');
    expect(text(renderer)).toContain('Share the code ABCDEFGHJK');
  });

  it('rejects an empty club name without calling the server', async () => {
    const api = stubApi();
    const renderer = await render(api);

    await press(renderer, 'Create club');

    expect(api.createClub).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('Give the club a name');
  });

  it('lists the clubs the account is in with role and size', async () => {
    const renderer = await render(stubApi({ clubs: [club({ role: 'admin' })] }));
    expect(text(renderer)).toContain('Morning Movers');
    expect(text(renderer)).toContain('Admin');
    expect(text(renderer)).toContain('3 members');
  });
});

describe('Club detail', () => {
  it('offers an owner promotion and removal, and neither on their own row', async () => {
    const api = stubApi({
      clubs: [club({ role: 'owner' })],
      members: [member(ME, 'owner', 'Maya'), member(RAVI, 'member', 'Ravi')]
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(byLabel(renderer, (label) => label === 'Make Ravi an admin')).toHaveLength(1);
    expect(byLabel(renderer, (label) => label === 'Remove Ravi from the club')).toHaveLength(1);
    // The owner's own row is still announced, it just carries no action.
    expect(byLabel(renderer, (label) => /^(Make|Remove) Maya/.test(label))).toHaveLength(0);
    expect(byLabel(renderer, (label) => label === 'Maya. Owner. This is you.')).toHaveLength(1);
  });

  it('offers a plain member no moderation controls at all', async () => {
    const api = stubApi({
      clubs: [club({ role: 'member' })],
      members: [member(ME, 'member', 'Maya'), member(RAVI, 'owner', 'Ravi')]
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(byLabel(renderer, (label) => label.startsWith('Make '))).toHaveLength(0);
    expect(byLabel(renderer, (label) => label.startsWith('Remove '))).toHaveLength(0);
    expect(byLabel(renderer, (label) => label === 'Archive this club')).toHaveLength(0);
  });

  it('promotes a member through the server', async () => {
    const api = stubApi({
      clubs: [club({ role: 'owner' })],
      members: [member(RAVI, 'member', 'Ravi')]
    });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Make Ravi an admin');

    expect(api.setClubMemberRole).toHaveBeenCalledWith(CLUB, RAVI, 'admin');
    expect(text(renderer)).toContain('Ravi is now an admin.');
  });

  it('warns what removal does before it is pressed', async () => {
    const api = stubApi({
      clubs: [club({ role: 'admin' })],
      members: [member(RAVI, 'member', 'Ravi')]
    });
    const renderer = await render(api);
    await openClub(renderer);

    const remove = byLabel(renderer, (label) => label === 'Remove Ravi from the club')[0]!;
    expect(String(remove.props.accessibilityHint)).toContain('rejoin with the invite code');
  });

  it('explains why an owner of a populated club cannot leave', async () => {
    const api = stubApi({ clubs: [club({ role: 'owner', memberCount: 3 })] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(byLabel(renderer, (label) => label === 'Leave this club')).toHaveLength(0);
    expect(text(renderer)).toContain('archive it before leaving');
  });

  it('requires a second press to archive, having said what it costs', async () => {
    const api = stubApi({ clubs: [club({ role: 'owner', memberCount: 3 })] });
    const renderer = await render(api);
    await openClub(renderer);

    await press(renderer, 'Archive this club');
    expect(api.archiveClub).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('removes access for everyone, including you');

    await press(renderer, 'Confirm archiving this club');
    expect(api.archiveClub).toHaveBeenCalledWith(CLUB);
  });

  it('shows the invite code and who can use it', async () => {
    const api = stubApi({ clubs: [club({ role: 'owner' })] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('ABCDEFGHJK');
    expect(text(renderer)).toContain('Anyone with this code can join');
    // Spelled out so a screen reader does not run the characters together.
    expect(byLabel(renderer, (label) => label === 'Invite code A B C D E F G H J K')).toHaveLength(
      1
    );
  });

  it('explains that a blocked member is absent while the count is not', async () => {
    const api = stubApi({
      clubs: [club({ role: 'member' })],
      members: [member(ME, 'member', 'Maya')]
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('Blocked members are hidden but included in the total');
  });

  it('shows what the board scores and what stays private', async () => {
    const api = stubApi({ clubs: [club()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('Ranked by weekly active minutes');
    expect(text(renderer)).toContain('Clubs can’t see');
    expect(text(renderer)).toContain('pace, route or location');
  });
});

describe('Club relay', () => {
  it('shows the club total against the target and the reader own share', async () => {
    const api = stubApi({ clubs: [club()], relays: [relay()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('450 minutes of 600');
    expect(text(renderer)).toContain('3 members contributed');
    expect(text(renderer)).toContain('You added 75 minutes');
    expect(text(renderer)).toContain('In progress');
  });

  it('never shows another member contribution, only counts and totals', async () => {
    const api = stubApi({
      clubs: [club()],
      members: [member(ME, 'member', 'Maya'), member(RAVI, 'owner', 'Ravi')],
      relays: [relay()]
    });
    const renderer = await render(api);
    await openClub(renderer);

    const rendered = text(renderer);
    // Ravi appears as a member, but no figure is ever attached to their name.
    expect(rendered).toContain('Ravi');
    expect(rendered).not.toMatch(/Ravi[^|]*\d+ minutes/);
  });

  it('announces the relay as one unit with a percentage a screen reader can use', async () => {
    const api = stubApi({ clubs: [club()], relays: [relay()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(
      byLabel(renderer, (label) => label.startsWith('This week. 75 percent of the club target.'))
    ).toHaveLength(1);
  });

  it('reports a met target without saying how far past it the club went', async () => {
    const api = stubApi({
      clubs: [club()],
      relays: [relay({ totalUnits: 1800, progressPercent: 100, goalMet: true })]
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('Target met');
    expect(text(renderer)).not.toContain('300%');
  });

  it('explains that a relay is cooperative and pace-free where it is shown', async () => {
    const api = stubApi({ clubs: [club()], relays: [relay()] });
    const renderer = await render(api);
    await openClub(renderer);

    const rendered = text(renderer);
    expect(rendered).toContain('weekly limit');
    expect(rendered).toContain('only the club total');
  });

  it('offers the target field to an admin and not to a member', async () => {
    const asAdmin = await render(stubApi({ clubs: [club({ role: 'admin' })], relays: [relay()] }));
    await openClub(asAdmin);
    expect(byLabel(asAdmin, (label) => label === 'Weekly relay target in minutes')).toHaveLength(1);

    const asMember = await render(
      stubApi({ clubs: [club({ role: 'member' })], relays: [relay()] })
    );
    await openClub(asMember);
    expect(byLabel(asMember, (label) => label === 'Weekly relay target in minutes')).toHaveLength(
      0
    );
    expect(text(asMember)).not.toContain('Save weekly target');
  });

  it('saves a target for the open week only', async () => {
    const api = stubApi({ clubs: [club({ role: 'owner' })], relays: [] });
    const renderer = await render(api);
    await openClub(renderer);

    const field = renderer.root
      .findAllByType('TextInput' as React.ElementType)
      .find((node) => node.props.accessibilityLabel === 'Weekly relay target in minutes')!;
    await act(async () =>
      (field.props as { onChangeText: (v: string) => void }).onChangeText('600')
    );
    await press(renderer, 'Save weekly relay target');

    expect(api.setClubRelayTarget).toHaveBeenCalledWith(CLUB, 600);
    expect(text(renderer)).toContain('This week target is 600 minutes.');
  });

  it('rejects a target outside the published bounds without calling the server', async () => {
    const api = stubApi({ clubs: [club({ role: 'owner' })], relays: [] });
    const renderer = await render(api);
    await openClub(renderer);

    const field = renderer.root
      .findAllByType('TextInput' as React.ElementType)
      .find((node) => node.props.accessibilityLabel === 'Weekly relay target in minutes')!;
    await act(async () =>
      (field.props as { onChangeText: (v: string) => void }).onChangeText('10')
    );
    await press(renderer, 'Save weekly relay target');

    expect(api.setClubRelayTarget).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('between 60 and 20000 minutes');
  });

  it('says no target is set rather than showing a zero relay', async () => {
    const api = stubApi({ clubs: [club({ role: 'member' })], relays: [] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('No target this week');
    expect(text(renderer)).toContain('An owner or admin can set one');
  });
});

describe('the club weekly board', () => {
  it('ranks members by counted minutes and marks the reader', async () => {
    const api = stubApi({ clubs: [club()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(api.getClubBoard).toHaveBeenCalledWith(CLUB);
    const rendered = text(renderer);
    expect(rendered).toContain('#1');
    expect(rendered).toContain('Ravi');
    expect(rendered).toContain('200 minutes');
    expect(rendered).toContain('Maya');
    expect(rendered).toContain('(you)');
    // An entry is minutes and a rank; there is no pace, distance, or place in it.
    const labels = byLabel(renderer, (label) => label.startsWith('Rank ')).map((node) =>
      String((node.props as Record<string, unknown>)['accessibilityLabel'])
    );
    expect(labels).toEqual(['Rank 1. Ravi. 200 minutes.', 'Rank 2. Maya, you. 120 minutes.']);
  });

  it('shows no names to a member who has not joined the board', async () => {
    const api = stubApi({
      clubs: [club()],
      board: board({ participating: false, entries: [] })
    });
    const renderer = await render(api);
    await openClub(renderer);

    const rendered = text(renderer);
    expect(rendered).toContain('Join to see standings and share');
    expect(rendered).not.toContain('Ravi');
    expect(byLabel(renderer, (label) => label === 'Join club boards')).toHaveLength(1);
  });

  it('says what joining publishes before it is joined', async () => {
    const api = stubApi({
      clubs: [club()],
      board: board({ participating: false, entries: [] })
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('share your weekly minutes with every club');
  });

  it('joins the board and reloads what the server will now return', async () => {
    const api = stubApi({
      clubs: [club()],
      board: board({ participating: false, entries: [] })
    });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Join club boards');

    expect(api.setClubBoardParticipation).toHaveBeenCalledWith(true);
    expect(api.getClubBoard).toHaveBeenCalledTimes(2);
    expect(text(renderer)).toContain('Weekly minutes shared with your clubs');
  });

  it('leaves the board without deleting anything the member cannot get back', async () => {
    const api = stubApi({ clubs: [club()] });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Leave club boards');

    expect(api.setClubBoardParticipation).toHaveBeenCalledWith(false);
    expect(text(renderer)).toContain('Weekly minutes hidden from your clubs');
  });

  it('says why the board is empty when nobody else has joined', async () => {
    const api = stubApi({
      clubs: [club()],
      board: board({ entries: [] })
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('Nobody else in this club has joined the board yet.');
  });

  it('reports a failed board change without claiming it worked', async () => {
    const api = stubApi({
      clubs: [club()],
      setBoardParticipation: async () => {
        throw new ApiFailure(404, 'Club not found');
      }
    });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Leave club boards');

    expect(text(renderer)).toContain('Reload to refresh');
  });
});

describe('the club challenge', () => {
  it('says an owner can open one when no contest is running', async () => {
    const api = stubApi({ clubs: [club({ role: 'owner' })] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('No challenge is running. Open one below.');
    expect(byLabel(renderer, (label) => label === 'Open challenge')).toHaveLength(1);
    // Nothing to read standings for, so nothing is asked for.
    expect(api.getClubChallengeStandings).not.toHaveBeenCalled();
  });

  it('tells a plain member who can open one instead of offering the control', async () => {
    const api = stubApi({ clubs: [club()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('An owner or admin can open one');
    expect(byLabel(renderer, (label) => label === 'Open challenge')).toHaveLength(0);
  });

  it('opens a contest with the chosen mode and length, and enrols nobody', async () => {
    const api = stubApi({ clubs: [club({ role: 'admin' })] });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Run for 14 days');
    await press(renderer, 'Score on Active days');
    await press(renderer, 'Open challenge');

    expect(api.openClubChallenge).toHaveBeenCalledWith(CLUB, 'active_days', 14);
    expect(text(renderer)).toContain('Challenge opened.');
  });

  it('shows the standings to a member who is in the contest', async () => {
    const api = stubApi({ clubs: [club()], challenges: [challenge()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(api.getClubChallengeStandings).toHaveBeenCalledWith(CLUB, CHALLENGE);
    const rendered = text(renderer);
    expect(rendered).toContain('RUNNING');
    expect(rendered).toContain('3 members in it');
    expect(rendered).toContain('Ravi');
    expect(rendered).toContain('200 minutes');
    expect(rendered).toContain('(you)');
  });

  it('says what joining publishes, including the days already passed', async () => {
    const api = stubApi({
      clubs: [club()],
      // An empty board keeps this test about the challenge alone: the only
      // other name on this screen would come from the weekly board.
      board: board({ entries: [] }),
      challenges: [challenge({ joined: false })],
      standings: standings({ challenge: challenge({ joined: false }), entries: [] })
    });
    const renderer = await render(api);
    await openClub(renderer);

    const rendered = text(renderer);
    expect(rendered).toContain('Scores include earlier days of this challenge');
    expect(rendered).not.toContain('Ravi');
    expect(byLabel(renderer, (label) => label === 'Join challenge')).toHaveLength(1);
  });

  it('joins the contest and reloads what the server will now return', async () => {
    const api = stubApi({ clubs: [club()], challenges: [challenge({ joined: false })] });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Join challenge');

    expect(api.setClubChallengeParticipation).toHaveBeenCalledWith(CLUB, CHALLENGE, true);
    expect(api.listClubChallenges).toHaveBeenCalledTimes(2);
    expect(text(renderer)).toContain('Challenge joined. Other entrants can see your score.');
  });

  it('lets a member leave and says they are no longer counted', async () => {
    const api = stubApi({ clubs: [club()], challenges: [challenge()] });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Leave challenge');

    expect(api.setClubChallengeParticipation).toHaveBeenCalledWith(CLUB, CHALLENGE, false);
    expect(text(renderer)).toContain('Your score is hidden');
  });

  it('says what cancelling costs before an admin does it', async () => {
    const api = stubApi({ clubs: [club({ role: 'admin' })], challenges: [challenge()] });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('No results will be saved');
    await press(renderer, 'Cancel challenge');
    expect(api.cancelClubChallenge).toHaveBeenCalledWith(CLUB, CHALLENGE);
    expect(text(renderer)).toContain('No results saved');
  });

  it('offers no join control once the window has closed', async () => {
    const api = stubApi({
      clubs: [club()],
      challenges: [challenge({ status: 'finished' })],
      standings: standings({ challenge: challenge({ status: 'finished' }), final: true })
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(text(renderer)).toContain('FINISHED');
    expect(byLabel(renderer, (label) => label === 'Join challenge')).toHaveLength(0);
    expect(byLabel(renderer, (label) => label === 'Leave challenge')).toHaveLength(0);
  });

  it('reports a refused contest without claiming it opened', async () => {
    const api = stubApi({
      clubs: [club({ role: 'owner' })],
      openChallenge: async () => {
        throw new ApiFailure(422, 'No club challenge rule is published');
      }
    });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Open challenge');

    expect(text(renderer)).toContain('No club challenge rule is published');
  });
});

describe('reporting from a club (M8 C.9)', () => {
  it('reports the club itself with a chosen reason', async () => {
    const api = stubApi({
      clubs: [club({ role: 'member' })],
      members: [member(ME, 'member', 'Maya')]
    });
    const renderer = await render(api);
    await openClub(renderer);
    await press(renderer, 'Report this club');
    const reason = byLabel(renderer, (label) => label.startsWith('Report for '))[0]!;
    await act(async () => (reason.props as { onPress: () => void }).onPress());
    await confirmReport();

    expect(api.fileReport).toHaveBeenCalledWith('club', CLUB, expect.any(String));
    expect(byLabel(renderer, (label) => label === 'Cancel the report')).toHaveLength(0);
  });

  it('offers Report on other members but never on your own row', async () => {
    const api = stubApi({
      clubs: [club({ role: 'member' })],
      members: [member(ME, 'member', 'Maya'), member(RAVI, 'owner', 'Ravi')]
    });
    const renderer = await render(api);
    await openClub(renderer);

    expect(byLabel(renderer, (label) => label === 'Report Ravi')).toHaveLength(1);
    expect(byLabel(renderer, (label) => label === 'Report Maya')).toHaveLength(0);
    await press(renderer, 'Report Ravi');
    const reason = byLabel(renderer, (label) => label.startsWith('Report for '))[0]!;
    await act(async () => (reason.props as { onPress: () => void }).onPress());
    await confirmReport();
    expect(api.fileReport).toHaveBeenCalledWith('account', RAVI, expect.any(String));
  });
});
