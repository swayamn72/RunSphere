import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { MAP_LICENCE_URL, mapCreditText } from '../maps/MapCredit';
import { failureMessage } from '../failure-copy';
import { PrivacyZoneList } from './PrivacyZoneList';
import { SharedWithYou } from './SharedWithYou';
import { SafetyInvitations } from './SafetyInvitations';
import { inviteFailureMessage, sentInvitationStatus } from './safety-invitations-model';
import { activeShareLabel, withShare } from './safety-shares-model';
import { PrivacySettingsScreen } from './PrivacySettingsScreen';
import { legalLinks } from './legal-model';
import {
  EXPORT_FAILED,
  EXPORT_FAILED_TITLE,
  EXPORT_SHARE_TITLE,
  exportShareText
} from './data-export-model';
import { AccountRecoveryScreen } from './AccountRecoveryScreen';
import { Alert, AppState, BackHandler, Linking, Share, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { BottomSheet } from '../components/BottomSheet';
import { Text, TextInput } from '../components/Text';
import * as Location from 'expo-location';
import { ZONE_IMPRECISE, ZONE_WEAK_FIX, zoneCenterFrom } from '../home-zone-model';
import { getRecordingLocationPermissionState } from '../location-permission';
import { currentZonePosition } from '../zone-position';
import { randomUUID } from 'expo-crypto';
import { activityRecorder } from '../activity-recorder.native';
import type {
  Sanction,
  PrivacyZoneResponse,
  SafetyContactResponse,
  SafetyShareResponse,
  WeeklyGoalResponse
} from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { BackHeader, PrimaryButton, Setting, SettingsGroup, Stat } from '../components/primitives';
import { AppearanceSettings } from './AppearanceSettings';
import { ColourThemePicker } from './ColourThemePicker';
import { useAppTheme } from '../theme/theme';
import { useAppStyles } from '../components/styles';
import { useConfirm } from '../components/useConfirm';
import { homeErrorState, type HomeRemoteState, weeklyGoalState } from './home-state';
import { AchievementsScreen } from './AchievementsScreen';
import { ClubsScreen } from './ClubsScreen';
import { CLUBS_ENABLED, WEARABLES_ENABLED } from '../launch-features';
import { healthConnect } from '../health-connect';
import { healthConnectStore } from '../account-on-phone';
import { WatchesScreen } from './WatchesScreen';
import { WATCHES_TITLE } from './watches-model';
import { NotificationsScreen } from './NotificationsScreen';
import { PickRunnerScreen } from './PickRunnerScreen';
import { NotificationSettingsScreen } from './NotificationSettingsScreen';
import { ProfileIdentityScreen } from './ProfileIdentityScreen';
import type { NotificationTarget } from './notifications-model';
import { profileInitials, profileNameLabel } from './profile-model';
import {
  AchievementRow,
  ProfileIdentityHead,
  ProfileLevel,
  ProfileOverviewSkeleton
} from './ProfileOverview';
import { ProfileTraining } from './ProfileTraining';
import { profileTrainingView, type TrainingWindow } from './profile-training-model';
import { RunLogSection } from './RunLogSection';
import { createProfileCache, type ProfileCache } from './profile-cache';
import { useOpenRun } from './RunDetailHost';
import { googleTokens } from '../google-sign-in';
import { GOOGLE_DELETE_BUTTON_LABEL, type GoogleTokenSource } from '../google-sign-in-model';
import { appleTokens } from '../apple-sign-in';
import { APPLE_DELETE_BUTTON_LABEL, type AppleTokenSource } from '../apple-sign-in-model';
import {
  accountProofFor,
  PROVIDER_PROOF_NOTE,
  requestProviderProof,
  type AccountProof
} from '../account-proof';
import { profileTurfPoints, FAIR_PLAY_PRIVACY } from './profile-overview-model';
import {
  DELETION_EXPLANATION,
  DELETION_RETENTION_NOTE,
  DELETION_TITLE,
  canSubmitDeletion,
  deletionFailure
} from './account-deletion-model';
import {
  APPEAL_CONSEQUENCE,
  NO_SANCTIONS_MESSAGE,
  appealFailureNotice,
  sanctionRows,
  validateAppeal
} from './moderation-model';
import { TEXT_TAP_SLOP } from '../components/touch';
import { HapticsSetting } from './HapticsSetting';
import { colourThemeLabels } from './appearance-model';
import { Chevron } from '../components/Chevron';
import { CrewAvatar } from '../components/CrewMascot';
import { pickedCrew } from '../crew';

type RemoteState = HomeRemoteState;

/**
 * The account's own moderation record (milestone 3.7).
 *
 * Loaded quietly: an account with nothing against it sees one reassuring line
 * rather than a section that looks like an accusation, and a failure leaves the
 * section out entirely rather than implying something exists that cannot be
 * read.
 */
const useSanctions = (api: MobileApiClient, enabled: boolean) => {
  const [sanctions, setSanctions] = useState<readonly Sanction[]>([]);
  const [loaded, setLoaded] = useState(false);
  const reload = () => {
    void api
      .listSanctions()
      .then((next) => {
        setSanctions(next);
        setLoaded(true);
      })
      .catch(() => setLoaded(false));
  };
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void api
      .listSanctions()
      .then((next) => {
        if (!active) return;
        setSanctions(next);
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(false);
      });
    return () => {
      active = false;
    };
  }, [api, enabled]);
  return { sanctions, loaded, reload };
};

const useWeeklyGoal = (api: MobileApiClient) => {
  const [goal, setGoal] = useState<WeeklyGoalResponse>();
  const [state, setState] = useState<RemoteState>('loading');
  const load = useCallback(async () => {
    setState('loading');
    try {
      const next = await api.getWeeklyGoal();
      setGoal(next);
      setState(weeklyGoalState(next));
    } catch (error) {
      setState(homeErrorState(error) === 'offline' ? 'offline' : 'error');
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  return { goal, state, load, setGoal, setState };
};

function useProfileResource<T>(
  resource: {
    peek: () => T | undefined;
    load: () => Promise<T>;
    onInvalidate: (listener: () => void) => () => void;
  },
  enabled: boolean
) {
  const [settled, setSettled] = useState<{ resource: typeof resource }>();
  const [generation, setGeneration] = useState(0);
  const retry = useCallback(() => {
    setSettled(undefined);
    setGeneration((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const finish = () => {
      if (active) setSettled({ resource });
    };
    const unsubscribe = resource.onInvalidate(retry);
    void resource.load().then(finish, finish);
    // Back from another app: reload through the resource's own freshness
    // window, so a quick switch costs nothing and a long absence refreshes
    // what is on screen, as Home and the XP badge already do.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void resource.load().then(finish, finish);
    });
    return () => {
      active = false;
      unsubscribe();
      subscription.remove();
    };
  }, [enabled, resource, retry, generation]);
  const value = resource.peek();
  return { value, loading: settled?.resource !== resource && value === undefined, retry };
}

export const START_FIRST_RUN = 'Start your first run';

export function ProfileScreen({
  api,
  cache,
  accountId,
  onLogout,
  onAccountDeleted,
  onSessionExpired,
  onReplayTour,
  onNavigate,
  onStartRun,
  onLeaveGoals,
  onOverviewChange,
  initialScreen = 'profile'
}: {
  api: MobileApiClient;
  cache?: ProfileCache | undefined;
  accountId: string | undefined;
  onLogout: () => void;
  /** The account is gone; the app clears this phone and offers a retry if that fails. */
  onAccountDeleted: () => void;
  onSessionExpired: () => void;
  /** Starts the guided tour again (M9 9.21, 9.25). */
  onReplayTour?: () => void;
  /** Leaves the Profile tab for a destination an inbox entry points at. */
  onNavigate?: (target: NotificationTarget) => void;
  /** Opens the Run tab: the one action an empty run log offers. */
  onStartRun?: () => void;
  /** Back from Weekly goals, only when Home opened it (`initialScreen="goals"`). */
  onLeaveGoals?: () => void;
  /** Whether the overview is showing. Pass a stable function: it is an effect dependency. */
  onOverviewChange?: (overview: boolean) => void;
  /**
   * Opens straight onto one of the sub-screens. The dashboard's bell arrives
   * here on `notifications`, so the inbox is one tap away rather than three.
   */
  initialScreen?: 'profile' | 'notifications' | 'settings' | 'privacy' | 'goals';
}) {
  const styles = useAppStyles();
  const { tokens, colourTheme } = useAppTheme();
  const [screen, setScreen] = useState<
    | 'profile'
    | 'settings'
    | 'safety'
    | 'privacy'
    | 'change-email'
    | 'goals'
    | 'identity'
    | 'picture'
    | 'notifications'
    | 'notification-settings'
    | 'achievements'
    | 'clubs'
    | 'delete-account'
    | 'look'
    | 'data'
    | 'help'
    | 'watches'
  >(initialScreen);
  // Edit profile and Achievements open from the overview and from Settings, so
  // their Back returns to whichever one the runner came from, not always Profile.
  const [returnTo, setReturnTo] = useState<'profile' | 'settings'>('profile');
  const openFrom = (from: 'profile' | 'settings', target: typeof screen) => {
    setReturnTo(from);
    setScreen(target);
  };
  const goBack = () => setScreen(returnTo);
  // Kept apart from `returnTo`, which "Your profile" still needs for its own Back.
  const [pictureFrom, setPictureFrom] = useState<'profile' | 'identity'>('profile');
  const openPicture = (from: typeof pictureFrom) => {
    setPictureFrom(from);
    setScreen('picture');
  };
  // Alerts opens from the inbox as well as from Settings. Kept apart from
  // `returnTo`, which the inbox still needs for its own Back.
  const [alertsReturnTo, setAlertsReturnTo] = useState<'notifications' | 'settings'>('settings');
  const openAlerts = (from: typeof alertsReturnTo) => {
    setAlertsReturnTo(from);
    setScreen('notification-settings');
  };
  // Android's back button goes up one screen, as the arrow does. Screens left
  // out answer it themselves, or keep what they did before.
  const backTo = (
    {
      settings: 'profile',
      look: 'settings',
      data: 'settings',
      help: 'settings',
      'change-email': 'data',
      'delete-account': 'data',
      privacy: returnTo,
      goals: returnTo,
      identity: returnTo,
      picture: pictureFrom
    } as Partial<Record<typeof screen, typeof screen>>
  )[screen];
  const leaveGoals = screen === 'goals' && initialScreen === 'goals' ? onLeaveGoals : undefined;
  useEffect(() => {
    if (!backTo) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (leaveGoals) leaveGoals();
      else setScreen(backTo);
      return true;
    });
    return () => subscription.remove();
  }, [backTo, leaveGoals]);
  const resources = useMemo(() => cache ?? createProfileCache(api), [api, cache]);
  const overview = screen === 'profile';
  // Before paint, so the start button never shows for a moment over an editor.
  useLayoutEffect(() => {
    onOverviewChange?.(overview);
    return () => onOverviewChange?.(false);
  }, [onOverviewChange, overview]);
  const { value: profile, loading: profileLoading } = useProfileResource(
    resources.profile,
    overview || screen === 'settings'
  );
  const { value: identity } = useProfileResource(
    resources.identity,
    overview || screen === 'settings'
  );
  const { value: progression, loading: progressionLoading } = useProfileResource(
    resources.progression,
    overview
  );
  const { value: achievements } = useProfileResource(resources.achievements, overview);
  const { value: overviewTurf } = useProfileResource(resources.turf, overview);
  const [windowWeeks, setWindowWeeks] = useState<TrainingWindow>(4);
  const training = useProfileResource(resources.training, overview);
  const trainingView = useMemo(
    () => (training.value ? profileTrainingView(training.value, windowWeeks) : undefined),
    [training.value, windowWeeks]
  );
  const handle = identity?.username;
  const mapCredit = mapCreditText();
  const legal = legalLinks((page) => api.legalPageUrl(page));
  const supportUrl = api.supportPageUrl();
  const hasHelp = Boolean(onReplayTour || supportUrl || legal.length > 0 || mapCredit);
  const loadRunLog = useCallback(
    (cursor?: string) => (cursor ? api.getRunLog(cursor) : resources.runs.load()),
    [api, resources]
  );
  const openRun = useOpenRun();
  const {
    sanctions,
    loaded: sanctionsLoaded,
    reload: reloadSanctions
  } = useSanctions(api, screen === 'settings' || screen === 'data');
  const [appealDrafts, setAppealDrafts] = useState<Readonly<Record<string, string>>>({});
  const [appealNotice, setAppealNotice] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [fairPlayOpen, setFairPlayOpen] = useState(false);
  const sendAppeal = async (sanctionId: string) => {
    const validation = validateAppeal(appealDrafts[sanctionId] ?? '');
    if (!validation.ok) {
      setAppealNotice(validation.message);
      return;
    }
    setAppealBusy(true);
    try {
      await api.appealSanction(sanctionId, validation.statement);
      setAppealNotice('Appeal sent. You will be told the decision and the reason for it.');
      setAppealDrafts((drafts) => ({ ...drafts, [sanctionId]: '' }));
      reloadSanctions();
    } catch (error) {
      setAppealNotice(appealFailureNotice(error));
    }
    setAppealBusy(false);
  };

  const confirmLogout = () =>
    Alert.alert(
      'Log out',
      "You'll be signed out on this phone, and runs that haven't been sent yet are cleared.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log out',
          style: 'destructive',
          onPress: onLogout
        }
      ]
    );
  const requestExport = async () => {
    try {
      const exportResult = await api.exportAccount();
      await Share.share({ title: EXPORT_SHARE_TITLE, message: exportShareText(exportResult) });
    } catch (error) {
      Alert.alert(EXPORT_FAILED_TITLE, failureMessage(error, EXPORT_FAILED));
    }
  };
  if (screen === 'delete-account')
    return (
      <DeleteAccountScreen
        api={api}
        onBack={() => setScreen('data')}
        onDeleted={onAccountDeleted}
        onSessionExpired={onSessionExpired}
      />
    );
  if (screen === 'safety' && accountId)
    return (
      <SafetyScreen
        api={api}
        accountId={accountId}
        onZonesChanged={() => resources.runs.invalidate(true)}
        onBack={() => setScreen('settings')}
      />
    );
  if (screen === 'change-email')
    return (
      <AccountRecoveryScreen
        api={api}
        kind="change-email"
        onBack={() => setScreen('data')}
        onDone={() => setScreen('data')}
      />
    );
  if (screen === 'privacy')
    return (
      <PrivacySettingsScreen api={api} onBack={goBack} onOpenSafety={() => setScreen('safety')} />
    );
  if (screen === 'goals') return <GoalsScreen api={api} onBack={leaveGoals ?? goBack} />;
  if (screen === 'identity')
    return (
      <ProfileIdentityScreen
        api={api}
        onBack={goBack}
        onSaved={resources.profile.write}
        onIdentitySaved={resources.identity.write}
        onOpenPicture={() => openPicture('identity')}
      />
    );
  if (screen === 'picture')
    return (
      <PickRunnerScreen
        api={api}
        avatarKey={profile?.cosmetic.avatarKey}
        initials={profileInitials(profile?.displayName)}
        onBack={() => setScreen(pictureFrom)}
        onSaved={resources.profile.write}
      />
    );
  if (screen === 'notifications')
    return (
      <NotificationsScreen
        api={api}
        onBack={goBack}
        onOpenSettings={() => openAlerts('notifications')}
        onOpenTarget={(target) => {
          // Location & safety is a screen here on Profile, not another tab.
          if (target === 'safety') {
            setScreen('safety');
            return;
          }
          setScreen('profile');
          onNavigate?.(target);
        }}
        onSessionExpired={onSessionExpired}
      />
    );
  if (screen === 'notification-settings')
    return (
      <NotificationSettingsScreen
        api={api}
        onBack={() => setScreen(alertsReturnTo)}
        onSessionExpired={onSessionExpired}
      />
    );
  if (screen === 'achievements')
    return <AchievementsScreen api={api} onBack={goBack} onSessionExpired={onSessionExpired} />;
  // Clubs have no tab in the five-tab bar, but ground can be held for one
  // (`TerritoryClaim.club`), so the screen that manages them has to be
  // reachable from somewhere. Settings is that somewhere.
  if (screen === 'watches' && WEARABLES_ENABLED && accountId)
    return (
      <WatchesScreen
        api={api}
        accountId={accountId}
        source={healthConnect}
        store={healthConnectStore}
        onBack={() => setScreen('settings')}
        onRunsChanged={() => resources.runs.invalidate(true)}
      />
    );
  if (screen === 'clubs' && CLUBS_ENABLED)
    return (
      <ClubsScreen
        api={api}
        accountId={accountId}
        onBack={() => setScreen('settings')}
        onSessionExpired={onSessionExpired}
      />
    );
  if (screen === 'look')
    return (
      <>
        <BackHeader label="Look and feel" onBack={() => setScreen('settings')} prominent />
        <AppearanceSettings />
        <ColourThemePicker />
        <HapticsSetting />
      </>
    );
  if (screen === 'data')
    return (
      <>
        <BackHeader label="Data and account" onBack={() => setScreen('settings')} prominent />
        <SettingsGroup>
          <Setting label="Change email" onPress={() => setScreen('change-email')} />
          <Setting label="Export your data" onPress={() => void requestExport()} />
          <Setting label="Delete account" destructive onPress={() => setScreen('delete-account')} />
        </SettingsGroup>
        {sanctionsLoaded && sanctions.length === 0 && (
          <SettingsGroup title="Account status">
            <Text style={styles.settingsHint}>{NO_SANCTIONS_MESSAGE}</Text>
          </SettingsGroup>
        )}
      </>
    );
  if (screen === 'help')
    return (
      <>
        <BackHeader label="Help & legal" onBack={() => setScreen('settings')} prominent />
        <SettingsGroup>
          {onReplayTour && (
            <Setting
              label="Replay the tour"
              onPress={() => {
                setScreen('profile');
                onReplayTour();
              }}
            />
          )}
          {supportUrl ? (
            <Setting
              label="Help and support"
              value="Answers and how to reach us"
              onPress={() => void Linking.openURL(supportUrl)}
            />
          ) : null}
          {legal.map((link) => (
            <Setting
              key={link.page}
              label={link.label}
              onPress={() => void Linking.openURL(link.url)}
            />
          ))}
          {mapCredit && (
            // The licence must stay easy to find once the map credit has gone (ADR-0031).
            <Setting
              label="Map data"
              value={mapCredit}
              onPress={() => void Linking.openURL(MAP_LICENCE_URL)}
            />
          )}
        </SettingsGroup>
      </>
    );

  // Only a runner with a warning or restriction sees this, first thing in Settings.
  const accountNotice = (sanctions.length > 0 || appealNotice !== '') && (
    <SettingsGroup title="Account status">
      {appealNotice !== '' && <Text style={styles.settingsHint}>{appealNotice}</Text>}
      {sanctionRows(sanctions).map((row) => (
        <View
          key={row.id}
          accessible
          accessibilityLabel={row.accessibilityLabel}
          style={styles.settingStack}
        >
          <Text style={styles.rowTitle}>{`${row.kindLabel} · ${row.statusLabel}`}</Text>
          <Text style={styles.rowDetail}>{row.statement}</Text>
          <Text style={styles.settingsHint}>{row.effectLabel}</Text>
          <Text style={styles.settingsHint}>{row.endsLabel}</Text>
          {row.appealStatusLabel && (
            <Text style={styles.settingsHint}>{row.appealStatusLabel}</Text>
          )}
          {row.canAppeal && (
            <>
              <Text style={styles.settingsHint}>{APPEAL_CONSEQUENCE}</Text>
              <TextInput
                accessibilityLabel={`Appeal the ${row.kindLabel.toLowerCase()}`}
                multiline
                onChangeText={(text) =>
                  setAppealDrafts((drafts) => ({ ...drafts, [row.id]: text }))
                }
                placeholder="What should a moderator know?"
                placeholderTextColor={tokens.text.secondary}
                style={styles.input}
                value={appealDrafts[row.id] ?? ''}
              />
              <PrimaryButton
                accessibilityLabel="Send appeal"
                label={appealBusy ? 'Sending…' : 'Send appeal'}
                disabled={appealBusy}
                onPress={() => void sendAppeal(row.id)}
              />
            </>
          )}
        </View>
      ))}
    </SettingsGroup>
  );
  const character = pickedCrew(profile?.cosmetic.avatarKey);
  const settingsView = (
    <>
      {accountNotice}
      <SettingsGroup>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Your profile"
          onPress={() => openFrom('settings', 'identity')}
          style={({ pressed }) => [styles.settingsPerson, pressed && styles.buttonPressed]}
        >
          <View style={[styles.bigAvatar, styles.profileIdentityAvatar]}>
            {character ? (
              <CrewAvatar character={character} size={64} />
            ) : (
              <Text style={styles.bigAvatarText}>{profileInitials(profile?.displayName)}</Text>
            )}
          </View>
          <View style={styles.flexCopy}>
            <Text style={styles.sectionTitle}>{profileNameLabel(profile?.displayName)}</Text>
            <Text style={styles.rowDetail}>{handle ? `@${handle}` : 'Your profile'}</Text>
          </View>
          <Chevron direction="forward" size={16} color={tokens.text.secondary} />
        </Pressable>
      </SettingsGroup>
      <SettingsGroup>
        <Setting
          icon="palette"
          label="Look and feel"
          value={colourThemeLabels[colourTheme]}
          onPress={() => setScreen('look')}
        />
        <Setting icon="bell" label="Alerts" onPress={() => openAlerts('settings')} />
        <Setting icon="target" label="Weekly goals" onPress={() => openFrom('settings', 'goals')} />
        {WEARABLES_ENABLED && accountId && (
          <Setting icon="watch" label={WATCHES_TITLE} onPress={() => setScreen('watches')} />
        )}
        {CLUBS_ENABLED && <Setting icon="users" label="Clubs" onPress={() => setScreen('clubs')} />}
      </SettingsGroup>
      {/* The privacy notice sends runners to this heading and to "Data and account" by name. */}
      <SettingsGroup title="Privacy & safety">
        <Setting
          icon="eye"
          label="Privacy & visibility"
          onPress={() => openFrom('settings', 'privacy')}
        />
        <Setting icon="map-pin" label="Location & safety" onPress={() => setScreen('safety')} />
        <Setting
          icon="shield-check"
          label="How we check runs"
          onPress={() => setFairPlayOpen(true)}
        />
      </SettingsGroup>
      <SettingsGroup>
        <Setting icon="user" label="Data and account" onPress={() => setScreen('data')} />
        {hasHelp && (
          <Setting
            icon="circle-question-mark"
            label="Help & legal"
            onPress={() => setScreen('help')}
          />
        )}
        <Setting icon="log-out" label="Log out" onPress={confirmLogout} />
      </SettingsGroup>
      <BottomSheet
        visible={fairPlayOpen}
        title="How we check runs"
        onClose={() => setFairPlayOpen(false)}
        actions={<PrimaryButton label="Done" onPress={() => setFairPlayOpen(false)} />}
      >
        {FAIR_PLAY_PRIVACY.map((detail) => (
          <Text key={detail} style={styles.lead}>
            {detail}
          </Text>
        ))}
      </BottomSheet>
    </>
  );

  // Settings live behind the gear rather than under the overview: the profile
  // is something a person looks at, and a wall of account rows underneath it
  // buried the identity the screen exists to show.
  if (screen === 'settings')
    return (
      <>
        <BackHeader label="Settings" onBack={() => setScreen('profile')} prominent />
        {settingsView}
      </>
    );

  return (
    <View style={styles.profileStack}>
      {profileLoading ? (
        <ProfileOverviewSkeleton section="identity" />
      ) : (
        <ProfileIdentityHead
          name={profileNameLabel(profile?.displayName)}
          initials={profileInitials(profile?.displayName)}
          {...(handle ? { handle } : {})}
          avatarKey={profile?.cosmetic.avatarKey}
          progression={progression}
          {...(profile?.cosmetic.tier ? { tier: profile.cosmetic.tier } : {})}
          flush
          onPickAvatar={() => openPicture('profile')}
          onEditName={() => openFrom('profile', 'identity')}
          onOpenSettings={() => setScreen('settings')}
        />
      )}
      <ProfileTraining
        view={trainingView}
        windowWeeks={windowWeeks}
        onWindowChange={setWindowWeeks}
        turfPoints={profileTurfPoints(overviewTurf)}
        loading={training.loading}
        onRetry={training.retry}
      />
      <RunLogSection
        load={loadRunLog}
        initialPage={resources.runs.peek()}
        onCleared={resources.runs.onCleared}
        owner
        preview
        flush
        {...(onStartRun ? { emptyAction: { label: START_FIRST_RUN, onPress: onStartRun } } : {})}
        {...(openRun
          ? {
              onOpenRun: (item, origin, measureOrigin, onDeleted) =>
                openRun({
                  item,
                  owner: true,
                  origin,
                  measureOrigin,
                  onDeleted: () => {
                    const firstPage = resources.runs.peek();
                    if (firstPage) {
                      resources.runs.write({
                        ...firstPage,
                        data: firstPage.data.filter(({ id }) => id !== item.id)
                      });
                    }
                    resources.runs.invalidate();
                    onDeleted();
                  }
                })
            }
          : {})}
      />
      {!progressionLoading && (
        <AchievementRow
          earned={
            progression?.achievements.length ?? achievements?.filter(({ earned }) => earned).length
          }
          total={achievements?.length}
          onOpen={() => openFrom('profile', 'achievements')}
        />
      )}
      {progression && <ProfileLevel summary={progression} />}
    </View>
  );
}

/**
 * In-app account deletion (ADR-0012). A dedicated screen rather than an alert
 * because Android alerts cannot hold a password field, and because a
 * permanent action deserves the full explanation in front of it.
 */
function DeleteAccountScreen({
  api,
  onBack,
  onDeleted,
  onSessionExpired,
  google = googleTokens,
  apple = appleTokens
}: {
  api: MobileApiClient;
  google?: GoogleTokenSource;
  apple?: AppleTokenSource;
  onBack: () => void;
  onDeleted: () => void;
  onSessionExpired: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [proof, setProof] = useState<AccountProof>('password');
  useEffect(() => {
    let current = true;
    void api
      .getIdentity()
      .then((identity) => {
        if (current) setProof(accountProofFor(identity, apple.available()));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, apple]);
  const submit = async () => {
    if (!canSubmitDeletion(password, submitting, proof)) return;
    setSubmitting(true);
    setFailure(undefined);
    try {
      if (proof !== 'password') {
        const outcome = await requestProviderProof(proof, { google, apple });
        if (!outcome.proof) {
          setSubmitting(false);
          if (outcome.problem) setFailure(outcome.problem);
          return;
        }
        await api.requestAccountDeletionWithProvider(outcome.proof);
      } else {
        await api.requestAccountDeletion(password);
      }
    } catch (error) {
      const next = deletionFailure(error, proof);
      setSubmitting(false);
      if (next.sessionExpired) {
        onSessionExpired();
        return;
      }
      setFailure(next.message);
      return;
    }
    setPassword('');
    onDeleted();
  };
  return (
    <>
      <BackHeader label={DELETION_TITLE} onBack={onBack} prominent compactTitle />
      <Text style={styles.lead}>{DELETION_EXPLANATION}</Text>
      <Text style={styles.privateNote}>{DELETION_RETENTION_NOTE}</Text>
      {proof !== 'password' ? (
        <Text style={styles.lead}>{PROVIDER_PROOF_NOTE[proof]}</Text>
      ) : (
        <>
          <Text style={styles.fieldLabel}>CURRENT PASSWORD</Text>
          <TextInput
            accessibilityLabel="Current password"
            secureTextEntry
            autoCapitalize="none"
            autoComplete="current-password"
            textContentType="password"
            value={password}
            onChangeText={setPassword}
            style={styles.input}
            placeholderTextColor={tokens.text.secondary}
          />
        </>
      )}
      {failure && (
        <Text accessibilityRole="alert" style={styles.privateNote}>
          {failure}
        </Text>
      )}
      <PrimaryButton
        label={
          submitting
            ? 'Deleting…'
            : proof === 'google'
              ? GOOGLE_DELETE_BUTTON_LABEL
              : proof === 'apple'
                ? APPLE_DELETE_BUTTON_LABEL
                : 'Delete my account permanently'
        }
        accessibilityLabel="Delete my account permanently"
        disabled={!canSubmitDeletion(password, submitting, proof)}
        onPress={() => void submit()}
      />
    </>
  );
}

function GoalsScreen({ api, onBack }: { api: MobileApiClient; onBack: () => void }) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const { goal, state, load, setGoal, setState } = useWeeklyGoal(api);
  const [minutes, setMinutes] = useState('150');
  const [distance, setDistance] = useState('5');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const { confirmed, confirm } = useConfirm();
  useEffect(() => {
    if (!goal) return;
    setMinutes(goal.activeMinutes.goal?.toString() ?? '');
    setDistance(goal.distanceMeters.goal ? (goal.distanceMeters.goal / 1000).toString() : '');
  }, [goal]);
  const save = async () => {
    const activeMinutes = Number(minutes);
    const distanceMeters = Math.round(Number(distance) * 1000);
    if (!activeMinutes && !distanceMeters) {
      setSaveError('Add minutes, kilometres, or both.');
      return;
    }
    setSaveError('');
    setSaving(true);
    try {
      setGoal(
        await api.saveWeeklyGoal({
          ...(activeMinutes ? { activeMinutes } : {}),
          ...(distanceMeters ? { distanceMeters } : {})
        })
      );
      setState('ready');
      confirm();
    } catch (error) {
      setSaveError(failureMessage(error, 'Goal not saved. Try again when connected.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <BackHeader label="Weekly goals" onBack={onBack} prominent />
      {state === 'loading' && <Text style={styles.privateNote}>Loading your week…</Text>}
      {state === 'error' && <ErrorState copy="We couldn't load your goal." onRetry={load} />}
      {goal && (
        <View style={styles.resultStats}>
          <Stat
            label="MINUTES"
            value={`${goal.activeMinutes.actual}`}
            suffix={goal.activeMinutes.goal ? `/${goal.activeMinutes.goal}` : ''}
            detail="This week"
          />
          <Stat
            label="DISTANCE"
            value={(goal.distanceMeters.actual / 1000).toFixed(1)}
            suffix="km"
            detail={
              goal.distanceMeters.goal
                ? `of ${(goal.distanceMeters.goal / 1000).toFixed(1)} km`
                : 'This week'
            }
          />
        </View>
      )}
      <Text style={styles.fieldLabel}>MINUTES RUNNING A WEEK</Text>
      <TextInput
        accessibilityLabel="Minutes running a week"
        keyboardType="number-pad"
        value={minutes}
        onChangeText={setMinutes}
        style={styles.input}
        placeholder="e.g. 150"
        placeholderTextColor={tokens.text.secondary}
      />
      <Text style={styles.fieldLabel}>KILOMETRES A WEEK</Text>
      <TextInput
        accessibilityLabel="Kilometres a week"
        keyboardType="decimal-pad"
        value={distance}
        onChangeText={setDistance}
        style={styles.input}
        placeholder="e.g. 5"
        placeholderTextColor={tokens.text.secondary}
      />
      <PrimaryButton
        accessibilityLabel="Save weekly goal"
        label={saving ? 'Saving…' : 'Save goal'}
        disabled={saving}
        onPress={() => void save()}
        confirmed={confirmed}
        confirmedLabel="Goal saved"
      />
      {saveError !== '' && (
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          {saveError}
        </Text>
      )}
    </>
  );
}

function SafetyScreen({
  api,
  accountId,
  onZonesChanged,
  onBack
}: {
  api: MobileApiClient;
  accountId: string;
  onZonesChanged: () => void;
  onBack: () => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [section, setSection] = useState<'overview' | 'zones' | 'contacts' | 'permissions'>(
    'overview'
  );
  const [zonesLoaded, setZonesLoaded] = useState(false);
  const [zoneName, setZoneName] = useState('Home');
  const [zoneStatus, setZoneStatus] = useState('');
  const [zones, setZones] = useState<readonly PrivacyZoneResponse[]>([]);
  const [activeShares, setActiveShares] = useState<readonly SafetyShareResponse[]>([]);
  const [contactEmail, setContactEmail] = useState('');
  const [contacts, setContacts] = useState<readonly SafetyContactResponse[]>([]);
  const [state, setState] = useState<RemoteState>('loading');
  const [shareStatus, setShareStatus] = useState('Off until you turn it on');
  const loadContacts = useCallback(async () => {
    try {
      const next = await api.listSafetyContacts();
      setContacts(next);
      setState(next.length ? 'ready' : 'empty');
    } catch {
      setState('offline');
    }
  }, [api]);
  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);
  useEffect(() => {
    // From the server, so a share started earlier can still be stopped here.
    void api
      .listActiveSafetyShares(accountId)
      .then(setActiveShares)
      .catch(() => undefined);
  }, [api, accountId]);
  const loadZones = useCallback(async () => {
    try {
      setZones(await api.listPrivacyZones());
      setZonesLoaded(true);
      setZoneStatus('');
    } catch (error) {
      setZoneStatus(failureMessage(error, "Couldn't load your hidden places. Try again."));
    }
  }, [api]);
  useEffect(() => {
    void loadZones();
  }, [loadZones]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (section === 'overview') onBack();
      else setSection('overview');
      return true;
    });
    return () => subscription.remove();
  }, [onBack, section]);
  const removeZone = async (zone: PrivacyZoneResponse) => {
    try {
      await api.deletePrivacyZone(zone.id);
      onZonesChanged();
      setZones((current) => current.filter((candidate) => candidate.id !== zone.id));
      setZoneStatus(`${zone.name} removed. New runs will show there.`);
    } catch (error) {
      setZoneStatus(failureMessage(error, "Couldn't remove that place. Try again."));
    }
  };
  const saveZone = async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setZoneStatus('Allow location so we can save this place.');
        return;
      }
      if (getRecordingLocationPermissionState(permission) !== 'precise') {
        setZoneStatus(ZONE_IMPRECISE);
        return;
      }
      const center = zoneCenterFrom(await currentZonePosition());
      if (!center) {
        setZoneStatus(ZONE_WEAK_FIX);
        return;
      }
      const zone = await api.createPrivacyZone({
        name: zoneName.trim() || 'Saved place',
        center
      });
      onZonesChanged();
      if (zonesLoaded) setZones((current) => [zone, ...current]);
      else await loadZones();
      setZoneStatus(
        `${zone.name} is hidden. Others won’t see your routes within ${zone.radiusMeters} m of it.`
      );
    } catch (error) {
      setZoneStatus(failureMessage(error, 'Couldn’t hide this place. Try again.'));
    }
  };
  const invite = async () => {
    try {
      const contact = await api.inviteSafetyContact({ email: contactEmail.trim() });
      setContacts((current) => [contact, ...current]);
      setContactEmail('');
      setState('ready');
    } catch (error) {
      Alert.alert("Couldn't invite", inviteFailureMessage(error));
    }
  };
  const startShare = async (contact: SafetyContactResponse) => {
    try {
      const recordingId = await activityRecorder.safety.reserve(
        accountId,
        randomUUID().toLowerCase()
      );
      const share = await api.startSafetyShare(
        {
          recordingId,
          safetyContactId: contact.id,
          durationMinutes: 60
        },
        accountId
      );
      setActiveShares((current) => withShare(current, share));
      setShareStatus('Set for your next run on this phone');
    } catch (error) {
      Alert.alert(
        'Couldn’t share',
        failureMessage(error, 'Check they’ve accepted your invite, then try again.')
      );
    }
  };
  const stopShare = async (share: SafetyShareResponse) => {
    try {
      await activityRecorder.safety.stopShare(accountId, share.id);
      const stopped = await activityRecorder.safety.flush(accountId, api);
      if (!stopped) {
        setShareStatus('Stop saved. We’ll try again when you’re online');
        return;
      }
      setActiveShares((current) => current.filter((item) => item.id !== share.id));
      setShareStatus('Sharing stopped');
    } catch (error) {
      Alert.alert("Couldn't stop sharing", failureMessage(error, 'Try again in a moment.'));
    }
  };
  const title =
    section === 'overview'
      ? 'Location & safety'
      : section === 'zones'
        ? 'Hidden places'
        : section === 'contacts'
          ? 'Safety contacts'
          : 'Location access';
  return (
    <>
      <BackHeader
        label={title}
        onBack={() => (section === 'overview' ? onBack() : setSection('overview'))}
        prominent
        compactTitle
      />
      {section === 'overview' ? (
        <>
          <SettingsGroup title="Safety">
            <Setting
              label="Hidden places"
              value={
                zonesLoaded
                  ? zones.length
                    ? `${zones.length} saved`
                    : 'None yet'
                  : 'Couldn’t load'
              }
              onPress={() => setSection('zones')}
            />
            <Setting
              label="Safety contacts"
              value={
                activeShares.length
                  ? 'Sharing now'
                  : state === 'loading'
                    ? 'Loading...'
                    : state === 'offline'
                      ? 'Couldn’t load'
                      : contacts.length
                        ? `${contacts.length} ${contacts.length === 1 ? 'contact' : 'contacts'}`
                        : 'None yet'
              }
              onPress={() => setSection('contacts')}
            />
            <Setting label="Location access" onPress={() => setSection('permissions')} />
          </SettingsGroup>
        </>
      ) : section === 'zones' ? (
        <>
          <Text style={styles.safetyBody}>
            Others never see your routes within 200 m of these places. Loops through them can’t
            claim ground.
          </Text>
          {zonesLoaded ? (
            <PrivacyZoneList zones={zones} onRemove={(zone) => void removeZone(zone)} />
          ) : zoneStatus ? (
            <ErrorState copy={zoneStatus} onRetry={loadZones} />
          ) : (
            <Text style={styles.privateNote}>Loading your hidden places…</Text>
          )}
          <Text style={styles.safetyFieldLabel}>Place name</Text>
          <TextInput
            accessibilityLabel="Place name"
            value={zoneName}
            onChangeText={setZoneName}
            style={styles.input}
            placeholder="Place name"
            placeholderTextColor={tokens.text.secondary}
          />
          <PrimaryButton label="Hide where I’m standing" onPress={() => void saveZone()} />
          {zoneStatus && zonesLoaded ? (
            <Text accessibilityLiveRegion="polite" style={styles.privateNote}>
              {zoneStatus}
            </Text>
          ) : null}
        </>
      ) : section === 'contacts' ? (
        <>
          {/* What needs an answer comes first, each in its own card. */}
          <SafetyInvitations api={api} />
          <SharedWithYou api={api} />
          <SettingsGroup title="Invite a contact">
            <Text style={styles.settingsHint}>
              They need to join TURFR and confirm their email first. They never see your exact spot,
              route or past runs.
            </Text>
            <View style={styles.settingStack}>
              <TextInput
                accessibilityLabel="Safety contact email"
                autoCapitalize="none"
                keyboardType="email-address"
                value={contactEmail}
                onChangeText={setContactEmail}
                style={styles.input}
                placeholder="contact@example.com"
                placeholderTextColor={tokens.text.secondary}
              />
              <PrimaryButton label="Send invite" onPress={() => void invite()} />
            </View>
            {state === 'loading' && (
              <Text style={styles.privateNote}>Loading safety contacts…</Text>
            )}
            {state === 'offline' && (
              <ErrorState
                copy="You’re offline, so we can’t load your contacts."
                onRetry={loadContacts}
              />
            )}
            {contacts.map((contact) => (
              <View key={contact.id} style={styles.contactRow}>
                <View style={styles.flexCopy}>
                  <Text style={styles.rowTitle}>{contact.email}</Text>
                  <Text style={styles.rowDetail}>{sentInvitationStatus(contact)}</Text>
                </View>
                {/* Accepting is the invited runner's to do (`SafetyInvitations`). */}
                {contact.status === 'accepted' ? (
                  <Pressable
                    hitSlop={TEXT_TAP_SLOP}
                    accessibilityRole="button"
                    onPress={() => void startShare(contact)}
                  >
                    <Text style={styles.link}>Share next run</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
            <View style={styles.notice}>
              <Text style={styles.noticeIcon}>⌖</Text>
              <View style={styles.flexCopy}>
                <Text style={styles.noticeTitle}>What they see</Text>
                <Text style={styles.noticeCopy}>
                  {shareStatus}. They see a rough area, at least 500 m wide and 15 minutes late. It
                  covers one run on this phone and stops when you finish, or 60 minutes after you
                  turn it on. If you lose signal, they may still see older updates until you’re back
                  or time runs out.
                </Text>
              </View>
            </View>
            {activeShares.map((share) => (
              <View key={share.id} style={styles.contactRow}>
                <Text style={[styles.rowDetail, styles.flexCopy]}>
                  {activeShareLabel(share, contacts)}
                </Text>
                <Pressable
                  hitSlop={TEXT_TAP_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel="Stop sharing"
                  onPress={() => void stopShare(share)}
                >
                  <Text style={[styles.link, styles.destructive]}>Stop sharing</Text>
                </Pressable>
              </View>
            ))}
          </SettingsGroup>
          <Text style={styles.safetyFooter}>
            TURFR is not an emergency service. If you’re in danger, call your local emergency
            number.
          </Text>
        </>
      ) : (
        <SettingsGroup title="Location access">
          <Setting
            label="Location"
            value="Only while you run"
            onPress={() => void Linking.openSettings()}
          />
        </SettingsGroup>
      )}
    </>
  );
}

function ErrorState({ copy, onRetry }: { copy: string; onRetry?: () => void }) {
  const styles = useAppStyles();
  return (
    <View style={[styles.notice, styles.warningNotice]}>
      <Text style={styles.noticeIcon}>!</Text>
      <View style={styles.flexCopy}>
        <Text style={styles.noticeTitle}>That didn’t work</Text>
        <Text style={styles.noticeCopy}>{copy}</Text>
        {onRetry && (
          <Pressable hitSlop={TEXT_TAP_SLOP} accessibilityRole="button" onPress={onRetry}>
            <Text style={styles.link}>Try again</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
