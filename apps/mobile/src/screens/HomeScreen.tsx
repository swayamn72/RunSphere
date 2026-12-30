import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { radius, space } from '@runsphere/ui';
import { AppState, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import type {
  Profile,
  ProgressionSummary,
  QuestSummary,
  TerritoryClaimSummary,
  WeeklyGoalResponse
} from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { LoopCallout } from '../components/LoopCallout';
import { CrewMascot } from '../components/CrewMascot';
import { pickedCrew, type CrewCharacter } from '../crew';
import { profileInitials } from './profile-model';
import { useAppStyles } from '../components/styles';
import { useLoopGuidance } from '../components/useLoopGuidance';
import type { LoopGuidanceCue } from '../loop-guidance';
import {
  dashboardPreviewEnabled,
  previewProgression,
  previewTurfQuests
} from './dashboard-preview';
import type { GlassPalette } from '../theme/glass';
import { useAppTheme } from '../theme/theme';
import {
  FriendsCard,
  HomeHeader,
  HomeLinkRow,
  HomeSectionTitle,
  HomeTurfCard,
  NextUpCard,
  QuestCard,
  WeekCard,
  WeekStrip
} from './HomeDashboard';
import {
  activeDaysPresentation,
  dashboardTiles,
  homeDateLabel,
  homeGreeting
} from './home-dashboard-model';
import { useGlass } from '../theme/use-glass';
import {
  goalLeftLabel,
  homeErrorState,
  homeStatusMessage,
  questListState,
  type HomeRemoteState,
  isQuietWeek,
  quietWeekCopy,
  weekMeasures,
  weeklyGoalMetrics,
  weeklyGoalState
} from './home-state';
import { unreadBadgeLabel, unreadIds } from './notifications-model';
import { TutorialTarget } from '../components/TutorialTarget';
import {
  progressionCardState,
  progressionErrorState,
  progressionStatusMessage,
  type ProgressionCardState
} from './home-progression-model';
import { claimableRunId } from './territory-claim-model';
import { useHomeExtras } from './use-home-extras';

interface HomeRemoteData {
  /** Unread inbox entries, for the header's marker. */
  readonly unreadCount: number;
  readonly goal: WeeklyGoalResponse | undefined;
  readonly goalState: HomeRemoteState;
  readonly quests: readonly QuestSummary[];
  readonly questState: HomeRemoteState;
  readonly progression: ProgressionSummary | undefined;
  readonly progressionState: ProgressionCardState;
  readonly turf: TerritoryClaimSummary | undefined;
  readonly profile: Profile | undefined;
  readonly reload: () => void;
}

/** A refresh, or one that fails, leaves what is already on screen alone. */
const hasContent = (state: HomeRemoteState | ProgressionCardState): boolean =>
  state === 'ready' || state === 'empty' || state === 'unpublished';

const homePreview = {
  unreadCount: 2,
  goal: {
    weekStartsOn: '2026-11-16',
    activeMinutes: { goal: 120, actual: 78 },
    distanceMeters: { goal: 15_000, actual: 9_400 }
  },
  goalState: 'ready',
  progression: previewProgression,
  progressionState: 'ready',
  turf: { claimCount: 7, totalAreaSqm: 84_000, lostCount: 1 },
  profile: {
    id: '00000000-0000-4000-8000-000000000001',
    displayName: 'Maya Chen',
    cosmetic: { avatarKey: 'loop-1', tier: 'Trailkeeper' },
    activityVisibility: 'private'
  },
  // The same multi-stop sample quests the quest map opens in preview.
  quests: previewTurfQuests,
  questState: 'ready'
} satisfies Omit<HomeRemoteData, 'reload'>;

const useHomeRemoteData = (api: MobileApiClient, onSessionExpired: () => void): HomeRemoteData => {
  const [goal, setGoal] = useState<WeeklyGoalResponse>();
  const [goalState, setGoalState] = useState<HomeRemoteState>('loading');
  const [quests, setQuests] = useState<readonly QuestSummary[]>([]);
  const [questState, setQuestState] = useState<HomeRemoteState>('loading');
  const [progression, setProgression] = useState<ProgressionSummary>();
  const [progressionState, setProgressionState] = useState<ProgressionCardState>('loading');
  const [turf, setTurf] = useState<TerritoryClaimSummary>();
  const [profile, setProfile] = useState<Profile>();
  /**
   * Unread notices, for the bell's marker only.
   *
   * A failure leaves the count at zero rather than showing a badge nobody can
   * explain: the inbox itself is the record, and Home's dot is a hint about it.
   */
  const [unreadCount, setUnreadCount] = useState(0);
  const mounted = useRef(true);
  const goalGeneration = useRef(0);
  const questGeneration = useRef(0);
  const progressionGeneration = useRef(0);
  const sessionExpirationHandled = useRef(false);

  const loadGoals = useCallback(() => {
    const generation = ++goalGeneration.current;
    setGoalState((shown) => (hasContent(shown) ? shown : 'loading'));
    void api
      .getWeeklyGoal()
      .then((next) => {
        if (!mounted.current || generation !== goalGeneration.current) return;
        setGoal(next);
        setGoalState(weeklyGoalState(next));
      })
      .catch((error: unknown) => {
        if (!mounted.current || generation !== goalGeneration.current) return;
        const state = homeErrorState(error);
        setGoalState((shown) => (hasContent(shown) ? shown : state));
        if (state === 'session-expired' && !sessionExpirationHandled.current) {
          sessionExpirationHandled.current = true;
          onSessionExpired();
        }
      });
  }, [api, onSessionExpired]);

  const loadQuests = useCallback(() => {
    const generation = ++questGeneration.current;
    setQuestState((shown) => (hasContent(shown) ? shown : 'loading'));
    void api
      .listQuests()
      .then((next) => {
        if (!mounted.current || generation !== questGeneration.current) return;
        setQuests(next);
        setQuestState(questListState(next));
      })
      .catch((error: unknown) => {
        if (!mounted.current || generation !== questGeneration.current) return;
        const state = homeErrorState(error);
        setQuestState((shown) => (hasContent(shown) ? shown : state));
        if (state === 'session-expired' && !sessionExpirationHandled.current) {
          sessionExpirationHandled.current = true;
          onSessionExpired();
        }
      });
  }, [api, onSessionExpired]);

  /**
   * The server owns XP, level, and weekly consistency (ADR-0005), so Home only
   * reads the summary. It never calls `POST /v1/progression/sync`, which would
   * make rendering Home a write, and never projects the open week locally.
   */
  const loadProgression = useCallback(() => {
    const generation = ++progressionGeneration.current;
    void Promise.resolve()
      .then(() => api.getTerritoryClaimSummary())
      .then((next) => {
        if (mounted.current && generation === progressionGeneration.current) setTurf(next);
      })
      .catch(() => undefined);
    setProgressionState((shown) => (hasContent(shown) ? shown : 'loading'));
    void api
      .getProgressionSummary()
      .then((next) => {
        if (!mounted.current || generation !== progressionGeneration.current) return;
        setProgression(next);
        setProgressionState(progressionCardState(next));
      })
      .catch((error: unknown) => {
        if (!mounted.current || generation !== progressionGeneration.current) return;
        const state = progressionErrorState(error);
        setProgressionState((shown) => (hasContent(shown) ? shown : state));
        if (state === 'session-expired' && !sessionExpirationHandled.current) {
          sessionExpirationHandled.current = true;
          onSessionExpired();
        }
      });
    // The greeting's name and monogram come from here. A missing profile
    // answers `404`, so a failure must leave the greeting neutral rather than
    // block the dashboard or invent an identity.
    void api
      .getProfile()
      .then((next) => {
        if (!mounted.current || generation !== progressionGeneration.current) return;
        setProfile(next);
      })
      .catch(() => undefined);
    void api
      .getNotificationInbox()
      .then((entries) => {
        if (!mounted.current || generation !== progressionGeneration.current) return;
        setUnreadCount(unreadIds(entries).length);
      })
      .catch(() => {
        if (mounted.current && generation === progressionGeneration.current) setUnreadCount(0);
      });
  }, [api, onSessionExpired]);

  const reload = useCallback(() => {
    if (dashboardPreviewEnabled) return;
    loadGoals();
    loadQuests();
    loadProgression();
  }, [loadGoals, loadProgression, loadQuests]);

  useEffect(() => {
    if (dashboardPreviewEnabled) return;
    mounted.current = true;
    sessionExpirationHandled.current = false;
    // Nothing from an earlier client may survive as "already on screen".
    setGoal(undefined);
    setGoalState('loading');
    setQuests([]);
    setQuestState('loading');
    setProgression(undefined);
    setProgressionState('loading');
    setProfile(undefined);
    setTurf(undefined);
    reload();
    return () => {
      mounted.current = false;
      goalGeneration.current += 1;
      questGeneration.current += 1;
      progressionGeneration.current += 1;
    };
  }, [reload]);

  const data = {
    unreadCount,
    goal,
    goalState,
    quests,
    questState,
    progression,
    progressionState,
    turf,
    profile
  };

  return {
    ...(dashboardPreviewEnabled ? homePreview : data),
    reload
  };
};

const RUN_CHECK_MS = 15_000;
const MAX_RUN_CHECKS = 8;

/**
 * Runs last seen being checked. Kept per client, not in the screen: Home unmounts
 * on every tab change, and a run can finish while the runner is elsewhere.
 */
const runsBeingChecked = new WeakMap<MobileApiClient, ReadonlySet<string>>();

/**
 * Watches this season's runs and calls `reload` once when one stops being
 * checked, when the app comes back to the front, and on `refresh`.
 */
const useHomeActivity = (api: MobileApiClient, reload: () => void, watchForeground: boolean) => {
  const [readyClaim, setReadyClaim] = useState<string>();
  /** Absent until the first answer. A list that won't load leaves it to the run log. */
  const [hasActivity, setHasActivity] = useState<boolean>();
  const refreshNow = useRef<() => void>(() => undefined);

  useEffect(() => {
    let generation = 0;
    let followUps = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const check = async (mustReload: boolean) => {
      const request = ++generation;
      clearTimeout(retry);
      const before = runsBeingChecked.get(api) ?? new Set<string>();
      let pending = before;
      try {
        const runs = await api.listActivities('current');
        if (request !== generation) return;
        pending = new Set(
          runs
            .filter((run) => run.status === 'received' || run.status === 'validating')
            .map((run) => run.id)
        );
        runsBeingChecked.set(api, pending);
        setReadyClaim(claimableRunId(runs));
        setHasActivity(pending.size > 0 || runs.some((run) => run.status === 'derived'));
      } catch {
        if (request !== generation) return;
        setHasActivity((known) => known ?? before.size > 0);
      }
      // After the run list, so these reads can't be older than what it said.
      if (mustReload || [...before].some((id) => !pending.has(id))) reload();
      if (pending.size > 0 && followUps < MAX_RUN_CHECKS) {
        followUps += 1;
        retry = setTimeout(() => void check(false), RUN_CHECK_MS);
      }
    };
    const refresh = () => {
      followUps = 0;
      void check(true);
    };
    refreshNow.current = refresh;
    setReadyClaim(undefined);
    setHasActivity(undefined);
    void check(false);
    const subscription = watchForeground
      ? AppState.addEventListener('change', (state) => {
          if (state === 'active') refresh();
          else {
            generation += 1;
            clearTimeout(retry);
          }
        })
      : undefined;
    return () => {
      generation += 1;
      clearTimeout(retry);
      subscription?.remove();
    };
  }, [api, reload, watchForeground]);

  const refresh = useCallback(() => refreshNow.current(), []);
  return { readyClaim, hasActivity, refresh };
};

export function HomeScreen({
  api,
  onOpenClaim,
  onStart,
  onOpenFriends,
  onOpenGoals,
  onOpenChallenges,
  onOpenQuests,
  onSelectQuest,
  onOpenMap,
  onOpenNotifications,
  onOpenProfile,
  onOpenPrivacy,
  onSessionExpired
}: {
  api: MobileApiClient;
  onOpenClaim?: (runId: string) => void;
  onStart: () => void;
  onOpenFriends: () => void;
  onOpenGoals: () => void;
  onOpenChallenges: () => void;
  onOpenQuests: () => void;
  onSelectQuest: (quest: QuestSummary) => void;
  onOpenMap: () => void;
  onOpenNotifications: () => void;
  onOpenProfile: () => void;
  /** Opens Privacy & visibility, for the one-time review prompt (ADR-0014). */
  onOpenPrivacy?: () => void;
  onSessionExpired: () => void;
}) {
  // Accounts from before usernames haven't seen their privacy settings yet.
  // Until they save them once, Home asks them to look (ADR-0014, SI.5).
  const [privacyUnreviewed, setPrivacyUnreviewed] = useState(false);
  useEffect(() => {
    let active = true;
    void api
      .getPrivacySettings()
      .then((settings) => {
        if (active) setPrivacyUnreviewed(!settings.reviewed);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const glass = useGlass();
  const local = useMemo(() => createStyles(tokens, glass), [tokens, glass]);
  const {
    unreadCount,
    goal,
    goalState,
    quests,
    questState,
    progression,
    progressionState,
    turf,
    profile,
    reload: reloadRemote
  } = useHomeRemoteData(api, onSessionExpired);
  const { extras, reload: reloadExtras } = useHomeExtras(api, turf);
  const reloadDashboard = useCallback(() => {
    // Partial stand-ins for the client may not have it.
    api.clearDashboardReads?.();
    reloadRemote();
    reloadExtras();
  }, [api, reloadExtras, reloadRemote]);
  const { readyClaim, hasActivity, refresh } = useHomeActivity(
    api,
    reloadDashboard,
    Boolean(onOpenClaim)
  );
  // The run log leaves out a run still being checked, so an empty log only
  // means "never run" once the run list agrees.
  const hasRun =
    hasActivity || (hasActivity === undefined && extras.hasRun === false)
      ? hasActivity
      : extras.hasRun;
  const metrics = goal ? weeklyGoalMetrics(goal) : [];
  const featured = metrics[0];
  const now = new Date();
  const activeDays = activeDaysPresentation(progression, now);
  const unreadLabel = unreadBadgeLabel(unreadCount);
  const statusMessage = homeStatusMessage(
    goalState,
    questState,
    progressionStatusMessage(progressionState)
  );

  // Home offers one cue: a week boundary the reader has actually crossed. The
  // hook drops it on a first run, when there is no earlier week to have reset.
  const guidanceCandidates = useMemo<readonly LoopGuidanceCue[]>(() => ['weekly-reset'], []);
  const guidance = useLoopGuidance(guidanceCandidates, { week: goal?.weekStartsOn });

  return (
    <>
      <Text accessibilityLiveRegion="polite" style={styles.visuallyHidden}>
        {statusMessage}
      </Text>

      <HomeHeader
        date={homeDateLabel(now)}
        greeting={homeGreeting(profile?.displayName)}
        initials={profileInitials(profile?.displayName)}
        avatarKey={profile?.cosmetic.avatarKey}
        {...(unreadLabel ? { unreadLabel } : {})}
        onOpenNotifications={onOpenNotifications}
        onOpenProfile={onOpenProfile}
      />

      {dashboardPreviewEnabled && <Text style={styles.muted}>Sample dashboard data</Text>}

      {activeDays && <WeekStrip card={activeDays} />}
      <WeekCard
        tiles={dashboardTiles(goal)}
        goal={featured}
        goalLeft={goalLeftLabel(goal)}
        measures={weekMeasures(goal, progression?.weeklyConsistency)}
        quiet={
          isQuietWeek(goal, progression?.weeklyConsistency)
            ? // Until the run log answers, only the heading: neither line may be true.
              hasRun === undefined
              ? 'waiting'
              : quietWeekCopy(!hasRun, goalLeftLabel(goal))
            : undefined
        }
        mascot={pickedCrew(profile?.cosmetic.avatarKey) ?? 'rho'}
        onStart={hasRun === false ? onStart : undefined}
        quests={quests}
        onOpenGoal={onOpenGoals}
        onOpenQuests={onOpenQuests}
      >
        {goalState === 'offline' && (
          <Guide
            local={local}
            styles={styles}
            character="rho"
            label="Weekly progress is unavailable offline."
            actionLabel="Try again"
            onAction={refresh}
          />
        )}
        {goalState === 'configuration' && (
          <Unavailable
            local={local}
            styles={styles}
            label="Weekly progress isn't available right now. Try again later."
          />
        )}
        {goalState === 'error' && (
          <Unavailable
            local={local}
            styles={styles}
            label="Weekly progress is unavailable."
            actionLabel="Try again"
            onAction={refresh}
          />
        )}
      </WeekCard>
      <TutorialTarget id="home-turf">
        <HomeTurfCard
          turf={turf}
          rank={extras.rank}
          ground={extras.ground}
          firstRun={hasRun === false}
          onPress={onOpenMap}
          onReviewLoop={readyClaim && onOpenClaim ? () => onOpenClaim(readyClaim) : undefined}
        />
      </TutorialTarget>
      {guidance.cue && <LoopCallout cue={guidance.cue} onDismiss={guidance.dismiss} />}
      {(progressionState === 'offline' || progressionState === 'error') && (
        <Unavailable
          local={local}
          styles={styles}
          label={
            progressionState === 'offline'
              ? 'Progression is unavailable offline.'
              : 'Progression is unavailable.'
          }
          actionLabel="Try again"
          onAction={refresh}
        />
      )}

      {privacyUnreviewed && onOpenPrivacy ? (
        <HomeLinkRow
          icon="profile"
          title="Review who can see you"
          detail="Choose what to share on your profile."
          accessibilityLabel="Review who can see you"
          onPress={onOpenPrivacy}
        />
      ) : null}

      <View>
        <TutorialTarget id="home-quests" style={local.questHeader}>
          <HomeSectionTitle>Quests</HomeSectionTitle>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Explore quests"
            onPress={onOpenQuests}
            style={local.viewAll}
          >
            <Text style={local.viewAllText}>View all</Text>
          </Pressable>
        </TutorialTarget>
        {questState === 'loading' && (
          <View style={local.questLoading}>
            <CrewMascot character="mira" accessibility={{ mode: 'decorative' }} size={48} />
            <Text style={styles.muted}>Looking for quests.</Text>
          </View>
        )}
        {questState === 'ready' &&
          quests
            .slice(0, 3)
            .map((quest) => (
              <QuestCard key={quest.id} quest={quest} onPress={() => onSelectQuest(quest)} />
            ))}
        {questState === 'empty' && (
          <Guide
            local={local}
            styles={styles}
            character="mira"
            label="No quests are available right now. You can explore or start a run."
            actionLabel="Explore"
            onAction={onOpenQuests}
          />
        )}
        {questState === 'offline' && (
          <Guide
            local={local}
            styles={styles}
            character="rho"
            label="Quests are unavailable offline."
            actionLabel="Try again"
            onAction={refresh}
          />
        )}
        {questState === 'configuration' && (
          <Unavailable
            local={local}
            styles={styles}
            label="Quests aren't available right now. Try again later."
          />
        )}
        {questState === 'error' && (
          <Unavailable
            local={local}
            styles={styles}
            label="Quests are unavailable."
            actionLabel="Try again"
            onAction={refresh}
          />
        )}
      </View>

      {extras.next && extras.next.length > 0 && (
        <NextUpCard items={extras.next} onPress={onOpenChallenges} />
      )}
      {/* A board of one is no board. */}
      {extras.friends && extras.friends.length > 1 && (
        <FriendsCard entries={extras.friends} onPress={onOpenFriends} />
      )}
    </>
  );
}

function Guide({
  local,
  styles,
  character,
  label,
  actionLabel,
  onAction
}: {
  local: ReturnType<typeof createStyles>;
  styles: ReturnType<typeof useAppStyles>;
  character: CrewCharacter;
  label: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <View style={local.guide}>
      <CrewMascot character={character} accessibility={{ mode: 'decorative' }} size={48} />
      <View style={styles.flexCopy}>
        <Text style={styles.muted}>{label}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={local.guideAction}
        >
          <Text style={local.guideActionText}>{actionLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Unavailable({
  local,
  styles,
  label,
  actionLabel,
  onAction
}: {
  local: ReturnType<typeof createStyles>;
  styles: ReturnType<typeof useAppStyles>;
  label: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={local.unavailable}>
      <Text style={styles.muted}>{label}</Text>
      {actionLabel && onAction && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={local.guideAction}
        >
          <Text style={local.guideActionText}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

const createStyles = (t: ReturnType<typeof useAppTheme>['tokens'], glass: GlassPalette) =>
  StyleSheet.create({
    questHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between'
    },
    viewAll: {
      backgroundColor: glass.card.fill,
      borderColor: glass.card.border,
      borderRadius: radius.pill,
      borderWidth: 1,
      justifyContent: 'center',
      // Matches the heading's own gap, which keeps the two level.
      marginBottom: space.sm,
      minHeight: 44,
      paddingHorizontal: space.md
    },
    viewAllText: { color: t.text.primary, fontSize: 14, fontWeight: '700' },
    guide: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      marginTop: space.md,
      minHeight: 64
    },
    guideAction: {
      alignSelf: 'flex-start',
      justifyContent: 'center',
      marginTop: space.sm,
      minHeight: 48,
      paddingHorizontal: space.xs
    },
    guideActionText: { color: t.text.accent, fontSize: 14, fontWeight: '700' },
    unavailable: { marginTop: space.md, minHeight: 64 },
    questLoading: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      marginTop: space.md,
      minHeight: 64
    }
  });
