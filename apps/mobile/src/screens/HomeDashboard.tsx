import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type {
  FriendStandingsResponse,
  QuestSummary,
  TerritoryClaimSummary
} from '@runsphere/contracts';
import { type SemanticTokens, radius, space } from '@runsphere/ui';
import { CrewAvatar, CrewMascot } from '../components/CrewMascot';
import { GlassCard } from '../components/GlassCard';
import { Pressable } from '../components/Pressable';
import { NavigationIcon } from '../components/NavigationIcon';
import { PixelLabel } from '../components/PixelLabel';
import { Text } from '../components/Text';
import { pickedCrew, type CrewCharacter } from '../crew';
import { MapCreditLabel } from '../maps/MapCredit';
import { MapPicture } from '../maps/MapPicture';
import { cameraFor, styleWithGround } from '../maps/map-snapshot-model';
import { themeTokens } from '../theme/colour-themes';
import type { GlassPalette } from '../theme/glass';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';
import { RunnerAvatar } from './RunnerIdentity';
import type { ActiveDaysPresentation, DashboardTile } from './home-dashboard-model';
import type { HomeGround, NextUp } from './home-extras-model';
import {
  noGroundCopy,
  questDistanceLabel,
  type EmptyCopy,
  type WeeklyGoalMetric,
  type WeekMeasure
} from './home-state';
import { standingRows } from './play-model';
import { formatTurfPoints } from './territory-claim-model';

type IconName = ComponentProps<typeof NavigationIcon>['name'];

function useHome() {
  const { tokens, colorScheme, colourTheme } = useAppTheme();
  const glass = useGlass();
  // Over a map, where the see-through surfaces of the glass scope can't be read.
  const { background } = themeTokens(colorScheme, colourTheme).solid;
  const styles = useMemo(
    () => createStyles(tokens, glass, background.surfaceRaised),
    [tokens, glass, background]
  );
  return { tokens, glass, styles };
}

export function HomeHeader({
  date,
  greeting,
  initials,
  avatarKey,
  unreadLabel,
  onOpenNotifications,
  onOpenProfile
}: {
  date: string;
  greeting: string;
  initials: string;
  avatarKey?: string | undefined;
  unreadLabel?: string;
  onOpenNotifications: () => void;
  onOpenProfile: () => void;
}) {
  const { tokens, styles } = useHome();
  const character = pickedCrew(avatarKey);
  return (
    <View style={styles.header}>
      <View style={styles.copy}>
        <Text style={styles.detail}>{date}</Text>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.greeting}>
          {greeting}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={unreadLabel ?? 'Notifications'}
        onPress={onOpenNotifications}
        style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}
      >
        <NavigationIcon name="bell" color={tokens.text.primary} />
        {unreadLabel && <View style={styles.badge} />}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open your profile"
        onPress={onOpenProfile}
        style={({ pressed }) => [styles.roundButton, pressed && styles.pressed]}
      >
        {character ? (
          <CrewAvatar character={character} size={46} />
        ) : (
          <Text style={styles.title}>{initials}</Text>
        )}
      </Pressable>
    </View>
  );
}

/** Monday to Sunday, with a dot under each day that had a run. */
export function WeekStrip({ card }: { card: ActiveDaysPresentation }) {
  const { styles } = useHome();
  return (
    <GlassCard accessible accessibilityLabel={card.accessibilityLabel} style={styles.week}>
      {card.days.map((day) => (
        <View key={day.index} style={[styles.day, day.today && styles.today]}>
          {day.letter && (
            <Text
              maxFontSizeMultiplier={1.3}
              style={[styles.dayLetter, day.today && styles.dayToday]}
            >
              {day.letter}
            </Text>
          )}
          {day.date !== undefined && (
            <Text
              maxFontSizeMultiplier={1.3}
              style={[styles.dayDate, day.today && styles.dayToday]}
            >
              {day.date}
            </Text>
          )}
          <View
            style={[styles.dot, day.active && (day.today ? styles.todayDot : styles.activeDot)]}
          />
        </View>
      ))}
    </GlassCard>
  );
}

const RING = { size: 104, stroke: 11 } as const;

function GoalRing({ progress }: { progress: number }) {
  const { glass, tokens, styles } = useHome();
  const r = (RING.size - RING.stroke) / 2;
  const around = 2 * Math.PI * r;
  const centre = RING.size / 2;
  const shown = Math.max(0, Math.min(100, progress));
  return (
    <View style={styles.ring}>
      <Svg width={RING.size} height={RING.size} style={styles.ringArt} accessible={false}>
        <Circle
          cx={centre}
          cy={centre}
          r={r}
          fill="none"
          stroke={glass.card.track}
          strokeWidth={RING.stroke}
        />
        {/* A round cap on an empty ring would draw a dot, which reads as progress. */}
        {shown > 0 && (
          <Circle
            cx={centre}
            cy={centre}
            r={r}
            fill="none"
            stroke={tokens.brand.lime}
            strokeWidth={RING.stroke}
            strokeLinecap="round"
            strokeDasharray={[(around * shown) / 100, around]}
            transform={`rotate(-90 ${centre} ${centre})`}
          />
        )}
      </Svg>
      <View style={styles.ringCentre}>
        <NavigationIcon name="runner" color={glass.button.ink} size={26} />
      </View>
    </View>
  );
}

const CIRCLES = 4;
const CIRCLE = 42;
/** Street level enough to tell one quest's area from another. */
const QUEST_ZOOM = 13.5;

/** Where a quest is, in a circle, until quests have photos of their own. */
function QuestCircle({ quest, style }: { quest: QuestSummary; style?: ViewStyle | undefined }) {
  const { styles, glass } = useHome();
  return (
    <View style={[styles.questCircle, style]}>
      <MapPicture
        id={`quest:${quest.id}`}
        camera={
          quest.mapPosition && {
            center: quest.mapPosition,
            zoom: QUEST_ZOOM,
            pitch: 0,
            width: CIRCLE * 1.5,
            height: CIRCLE * 1.5
          }
        }
      />
      <View style={[styles.questPin, { backgroundColor: glass.button.fill }]} />
    </View>
  );
}

function QuestsLine({ quests, onPress }: { quests: readonly QuestSummary[]; onPress: () => void }) {
  const { styles } = useHome();
  const more = quests.length - CIRCLES;
  const count = `${quests.length} ${quests.length === 1 ? 'quest' : 'quests'}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${count} to run. See them all`}
      onPress={onPress}
      style={({ pressed }) => [styles.questsLine, pressed && styles.pressed]}
    >
      <View style={styles.circles}>
        {quests.slice(0, CIRCLES).map((quest, index) => (
          <QuestCircle
            key={quest.id}
            quest={quest}
            style={index > 0 ? styles.overlap : undefined}
          />
        ))}
        {more > 0 && (
          <View style={[styles.questCircle, styles.overlap, styles.moreCircle]}>
            <Text maxFontSizeMultiplier={1.2} style={styles.moreText}>
              +{more}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.questsCopy}>
        <Text style={styles.title}>{count}</Text>
        <Text style={styles.detail}>to run</Text>
      </View>
    </Pressable>
  );
}

/** In place of a row of zeros: the runner's mascot, and what comes next. */
function QuietWeek({
  copy,
  mascot,
  onStart
}: {
  copy: EmptyCopy;
  mascot: CrewCharacter;
  onStart: (() => void) | undefined;
}) {
  const { styles, glass } = useHome();
  return (
    <>
      <View style={styles.row}>
        <View style={[styles.copy, styles.quietCopy]}>
          <Text accessibilityRole="header" style={styles.quietTitle}>
            {copy.title}
          </Text>
          <Text style={styles.detail}>{copy.detail}</Text>
        </View>
        <CrewMascot character={mascot} accessibility={{ mode: 'decorative' }} size={RING.size} />
      </View>
      {onStart && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Start your first run"
          onPress={onStart}
          style={({ pressed }) => [styles.quietStart, pressed && styles.pressed]}
        >
          <NavigationIcon name="run" color={glass.button.ink} size={20} solid />
          <Text style={styles.claimText}>Start your first run</Text>
        </Pressable>
      )}
    </>
  );
}

/**
 * The week in one card. Every part appears only once its number is known: no
 * goal, no ring or bar; no answer yet, no column.
 */
export function WeekCard({
  tiles,
  goal,
  goalLeft,
  measures,
  quiet,
  mascot,
  onStart,
  quests,
  onOpenGoal,
  onOpenQuests,
  children
}: {
  tiles: readonly DashboardTile[];
  goal: WeeklyGoalMetric | undefined;
  goalLeft: string | undefined;
  measures: readonly WeekMeasure[];
  /** What to say when nothing was run this week; `waiting` until that is known. */
  quiet: EmptyCopy | 'waiting' | undefined;
  mascot: CrewCharacter;
  /** Before the first run only: after it, the button beside the tabs is enough. */
  onStart: (() => void) | undefined;
  quests: readonly QuestSummary[];
  onOpenGoal: () => void;
  onOpenQuests: () => void;
  /** What to do when the week couldn't load. */
  children?: ReactNode;
}) {
  const { styles, glass } = useHome();
  const distance = tiles.find((tile) => tile.key === 'distance');
  const progressLabel = goal && `${goal.actual} / ${goal.goal}`;
  return (
    <GlassCard style={styles.weekCard}>
      {quiet === 'waiting' ? (
        <Text accessibilityRole="header" style={styles.cardHeading}>
          This week
        </Text>
      ) : quiet ? (
        <QuietWeek copy={quiet} mascot={mascot} onStart={onStart} />
      ) : (
        <>
          <View style={styles.row}>
            <View style={styles.copy}>
              <Text accessibilityRole="header" style={styles.cardHeading}>
                This week
              </Text>
              {distance && (
                <Text
                  accessibilityLabel={`${distance.label}, ${distance.value} ${distance.suffix ?? ''}`}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                  style={styles.big}
                >
                  {distance.value}
                  <Text style={styles.unit}> {distance.suffix}</Text>
                </Text>
              )}
              {goalLeft && <Text style={styles.detail}>{goalLeft}</Text>}
            </View>
            {goal && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`This week's goal. ${goal.label}: ${progressLabel}, ${goal.progress}%.`}
                onPress={onOpenGoal}
                style={({ pressed }) => pressed && styles.pressed}
              >
                <View
                  accessibilityRole="progressbar"
                  accessibilityLabel="Weekly goal progress"
                  accessibilityValue={{ min: 0, max: 100, now: goal.progress, text: progressLabel }}
                >
                  <GoalRing progress={goal.progress} />
                </View>
              </Pressable>
            )}
          </View>
          {measures.length > 0 && (
            <View style={styles.stats}>
              {measures.map((item, index) => (
                <View
                  key={item.key}
                  accessible
                  accessibilityLabel={item.accessibilityLabel}
                  style={[styles.stat, index > 0 && styles.statDivider]}
                >
                  <Text numberOfLines={1} style={styles.statLabel}>
                    {item.label}
                  </Text>
                  {item.progress !== undefined && (
                    <View style={styles.track}>
                      <View
                        style={[
                          styles.bar,
                          { backgroundColor: glass.measure[item.key], width: `${item.progress}%` }
                        ]}
                      />
                    </View>
                  )}
                  <Text adjustsFontSizeToFit numberOfLines={1} style={styles.statRest}>
                    <Text style={styles.statValue}>{item.value}</Text>
                    {item.rest}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </>
      )}
      {children}
      {quests.length > 0 && <QuestsLine quests={quests} onPress={onOpenQuests} />}
    </GlassCard>
  );
}

const MAP_PITCH = 45;
/** The clear part of the card: right of the score, above the pills. */
const GROUND = { x: 0.74, y: 0.36, width: 0.4, height: 0.42 } as const;

/** The score keeps its contrast whatever the map shows under it. */
function MapShade() {
  const { colorScheme, colourTheme } = useAppTheme();
  const canvas = themeTokens(colorScheme, colourTheme).solid.background.canvas;
  return (
    <Svg width="100%" height="100%" accessible={false}>
      <Defs>
        <LinearGradient id="turf-side" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={canvas} stopOpacity={0.94} />
          <Stop offset="0.42" stopColor={canvas} stopOpacity={0.8} />
          <Stop offset="0.75" stopColor={canvas} stopOpacity={0.12} />
        </LinearGradient>
        <LinearGradient id="turf-foot" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0.5" stopColor={canvas} stopOpacity={0} />
          <Stop offset="1" stopColor={canvas} stopOpacity={0.7} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#turf-side)" />
      <Rect width="100%" height="100%" fill="url(#turf-foot)" />
    </Svg>
  );
}

function TurfPill({ icon, label, value }: { icon: IconName; label: string; value: number }) {
  const { tokens, styles } = useHome();
  return (
    <View style={styles.pill}>
      <NavigationIcon name={icon} color={tokens.text.primary} size={18} />
      <Text numberOfLines={1} style={styles.pillLabel}>
        {label} <Text style={styles.pillValue}>{value}</Text>
      </Text>
    </View>
  );
}

/** A loop about to close, where the runner's ground will be. */
function LoopToCome() {
  const { tokens } = useHome();
  return (
    <Svg width="100%" height="100%" viewBox="0 0 100 100" accessible={false}>
      <Path
        d="M22 72 L14 38 L42 16 L78 26 L86 58 L62 82"
        fill="none"
        stroke={tokens.text.accent}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={5}
      />
      <Path
        d="M62 82 L22 72"
        fill="none"
        stroke={tokens.text.accent}
        strokeDasharray="5 8"
        strokeLinecap="round"
        strokeWidth={4}
      />
      <Circle cx={22} cy={72} r={6} fill={tokens.text.accent} />
    </Svg>
  );
}

/** The runner's ground on a still map, with the score beside it (ADR-0030). */
export function HomeTurfCard({
  turf,
  rank,
  ground,
  firstRun,
  onPress,
  onReviewLoop
}: {
  turf: TerritoryClaimSummary | undefined;
  rank: string | undefined;
  ground: HomeGround | undefined;
  firstRun: boolean;
  onPress: () => void;
  /** Present while a finished run has a loop waiting to be claimed. */
  onReviewLoop?: (() => void) | undefined;
}) {
  const { tokens, styles } = useHome();
  const [size, setSize] = useState<{ width: number; height: number }>();
  const points = turf && formatTurfPoints(turf.totalAreaSqm);
  const holds = Boolean(turf?.claimCount);
  const under = rank ?? 'this season';
  const empty =
    turf && !holds
      ? noGroundCopy({
          firstRun,
          lost: turf.lostCount > 0,
          loopWaiting: Boolean(onReviewLoop)
        })
      : undefined;
  return (
    <View
      style={styles.turf}
      onLayout={({ nativeEvent: { layout } }) => {
        const width = Math.round(layout.width);
        const height = Math.round(layout.height);
        if (width !== size?.width || height !== size.height) setSize({ width, height });
      }}
    >
      <MapPicture
        id={`turf:${ground?.id}:${size?.width}x${size?.height}`}
        camera={ground && size && cameraFor(ground.bounds, size, GROUND, MAP_PITCH)}
        decorate={(style) => styleWithGround(style, ground?.claims ?? [], tokens.zone.owned)}
      />
      <View pointerEvents="none" style={styles.fill}>
        <MapShade />
        {empty && !ground && (
          <View style={styles.loopToCome}>
            <LoopToCome />
          </View>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          empty
            ? `${empty.title}. ${empty.detail.replace(/\.$/, '')}`
            : points === undefined
              ? 'Turf'
              : `${points} Turf points, ${under}`,
          ...(holds ? [`Loops ${turf!.claimCount}`] : []),
          ...(turf?.lostCount ? [`To win back ${turf.lostCount}`] : []),
          'View map'
        ].join('. ')}
        onPress={onPress}
        style={({ pressed }) => [styles.turfBody, pressed && styles.pressed]}
      >
        <View style={styles.score}>
          <PixelLabel text="Turf points" color={tokens.text.accent} />
          {empty ? (
            <View style={styles.quietCopy}>
              <Text style={styles.quietTitle}>{empty.title}</Text>
              <Text style={styles.detail}>{empty.detail}</Text>
            </View>
          ) : points !== undefined ? (
            <>
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.big}>
                {points}
              </Text>
              <Text style={styles.turfUnder}>{under}</Text>
            </>
          ) : null}
        </View>
        {(holds || Boolean(turf?.lostCount)) && (
          <View style={styles.pills}>
            {holds && <TurfPill icon="route" label="Loops" value={turf!.claimCount} />}
            {Boolean(turf?.lostCount) && (
              <TurfPill icon="flag" label="To win back" value={turf!.lostCount} />
            )}
          </View>
        )}
      </Pressable>
      {onReviewLoop && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Claim your loop"
          onPress={onReviewLoop}
          style={({ pressed }) => [styles.claim, pressed && styles.pressed]}
        >
          <Text style={styles.claimText}>Claim your loop</Text>
        </Pressable>
      )}
      {/* For this map and the quest circles. In the layout, so it covers nothing. */}
      <MapCreditLabel style={styles.credit} />
    </View>
  );
}

/** Challenges to answer or being run. */
export function NextUpCard({ items, onPress }: { items: readonly NextUp[]; onPress: () => void }) {
  return (
    <>
      <HomeSectionTitle>Up next</HomeSectionTitle>
      {items.map((item) => (
        <HomeLinkRow
          key={item.id}
          icon="swords"
          title={item.title}
          detail={item.detail}
          accessibilityLabel={`${item.title}. ${item.detail}`}
          onPress={onPress}
        />
      ))}
    </>
  );
}

const FRIENDS = 3;

/** The top of the friends board, always with the runner on it. */
export function FriendsCard({
  entries,
  periodStart = '',
  onPress
}: {
  entries: FriendStandingsResponse['entries'];
  periodStart?: string;
  onPress: () => void;
}) {
  const { tokens, styles } = useHome();
  const rows = standingRows({ periodStart, periodEnd: periodStart, entries });
  const top = rows.slice(0, FRIENDS);
  const mine = rows.find((row) => row.isSelf);
  const shown = mine && !top.includes(mine) ? [...top.slice(0, FRIENDS - 1), mine] : top;
  return (
    <>
      <HomeSectionTitle>Friends this week</HomeSectionTitle>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Friends this week. ${shown.map((row) => row.accessibilityLabel).join('. ')}`}
        onPress={onPress}
        style={({ pressed }) => [styles.linkSlot, pressed && styles.pressed]}
      >
        <GlassCard style={styles.friends}>
          {shown.map((row) => (
            <View key={row.accountId} style={styles.row}>
              <Text style={[styles.friendRank, row.isSelf && { color: tokens.text.accent }]}>
                {row.rank}
              </Text>
              <RunnerAvatar name={row.displayName} avatarKey={row.avatarKey} />
              <Text numberOfLines={1} style={[styles.title, styles.copy]}>
                {row.isSelf ? 'You' : row.displayName}
              </Text>
              <Text style={styles.detail}>{row.minutesLabel}</Text>
            </View>
          ))}
        </GlassCard>
      </Pressable>
    </>
  );
}

export function HomeStartButton({ onPress }: { onPress: () => void }) {
  const { glass, styles } = useHome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Start a run"
      onPress={onPress}
      style={({ pressed }) => [styles.start, pressed && styles.pressed]}
    >
      <NavigationIcon name="runner" color={glass.button.ink} size={26} />
      <Text style={styles.startLabel}>Start a run</Text>
    </Pressable>
  );
}

export function HomeSectionTitle({ children }: { children: ReactNode }) {
  const { styles } = useHome();
  return (
    <Text accessibilityRole="header" style={styles.sectionTitle}>
      {children}
    </Text>
  );
}

export function HomeLinkRow({
  icon,
  title,
  detail,
  accessibilityLabel,
  onPress
}: {
  icon: IconName;
  title: string;
  detail?: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  const { tokens, styles } = useHome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.linkSlot, pressed && styles.pressed]}
    >
      <GlassCard style={[styles.row, styles.link]}>
        <View style={styles.linkIcon}>
          <NavigationIcon name={icon} color={tokens.text.primary} size={24} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>{title}</Text>
          {detail && <Text style={styles.detail}>{detail}</Text>}
        </View>
        <NavigationIcon name="chevron" color={tokens.text.primary} size={20} />
      </GlassCard>
    </Pressable>
  );
}

export function QuestCard({ quest, onPress }: { quest: QuestSummary; onPress: () => void }) {
  const { tokens, styles } = useHome();
  const detail = `${quest.checkpointCount} ${quest.checkpointCount === 1 ? 'stop' : 'stops'} · ${questDistanceLabel(quest.distanceMeters)}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${quest.title}, ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.linkSlot, pressed && styles.pressed]}
    >
      <GlassCard style={[styles.row, styles.link]}>
        <QuestCircle quest={quest} />
        <View style={styles.copy}>
          <Text style={styles.title}>{quest.title}</Text>
          <Text style={styles.detail}>{detail}</Text>
        </View>
        <NavigationIcon name="chevron" color={tokens.text.primary} size={20} />
      </GlassCard>
    </Pressable>
  );
}

const createStyles = (
  tokens: SemanticTokens,
  { card, button, measure }: GlassPalette,
  solidRaised: string
) =>
  StyleSheet.create({
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.sm,
      marginBottom: space.lg
    },
    copy: { flex: 1, minWidth: 0 },
    row: { alignItems: 'center', flexDirection: 'row', gap: space.md },
    detail: { color: card.textMuted, fontSize: 14, fontWeight: '500' },
    title: { color: tokens.text.primary, fontSize: 15, fontWeight: '700' },
    greeting: {
      color: tokens.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.4
    },
    roundButton: {
      alignItems: 'center',
      backgroundColor: card.fill,
      borderColor: card.border,
      borderRadius: radius.sheet,
      borderWidth: 1,
      height: 48,
      justifyContent: 'center',
      width: 48
    },
    badge: {
      backgroundColor: tokens.brand.lime,
      borderColor: tokens.background.canvas,
      borderRadius: radius.sm,
      borderWidth: 1,
      height: 10,
      position: 'absolute',
      right: 9,
      top: 8,
      width: 10
    },
    week: { flexDirection: 'row', marginBottom: space.lg, padding: space.xs },
    day: {
      alignItems: 'center',
      borderRadius: 20,
      flex: 1,
      gap: space.xs,
      paddingVertical: space.sm
    },
    today: { backgroundColor: button.fill },
    dayLetter: { color: card.textMuted, fontSize: 13, fontWeight: '500' },
    dayToday: { color: button.ink, fontWeight: '700' },
    dayDate: {
      color: tokens.text.primary,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    },
    dot: { borderRadius: 4, height: 8, width: 8 },
    activeDot: { backgroundColor: measure.ran },
    todayDot: { backgroundColor: button.ink },
    // Holds its place while the week loads, so what follows doesn't jump.
    weekCard: { marginBottom: space.lg, minHeight: 148, padding: space.lg },
    cardHeading: { color: tokens.text.primary, fontSize: 17, fontWeight: '600' },
    big: {
      color: tokens.text.primary,
      fontSize: 56,
      fontVariant: ['tabular-nums'],
      fontWeight: '600',
      letterSpacing: -1.5
    },
    unit: { color: card.textMuted, fontSize: 20, fontWeight: '500', letterSpacing: 0 },
    ring: {
      alignItems: 'center',
      height: RING.size,
      justifyContent: 'center',
      width: RING.size
    },
    ringArt: { position: 'absolute' },
    ringCentre: {
      alignItems: 'center',
      backgroundColor: button.fill,
      borderRadius: 31,
      height: 62,
      justifyContent: 'center',
      width: 62
    },
    quietCopy: { gap: space.sm },
    quietTitle: {
      color: tokens.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.4
    },
    quietStart: {
      alignItems: 'center',
      backgroundColor: button.fill,
      borderRadius: radius.pill,
      flexDirection: 'row',
      gap: space.sm,
      justifyContent: 'center',
      marginTop: space.lg,
      minHeight: 48
    },
    loopToCome: { height: 120, position: 'absolute', right: space.lg, top: 40, width: 120 },
    stats: { flexDirection: 'row', marginTop: space.lg },
    stat: { flex: 1, gap: 6, paddingRight: space.md },
    statDivider: { borderLeftColor: card.divider, borderLeftWidth: 1, paddingLeft: space.md },
    statLabel: { color: tokens.text.primary, fontSize: 13, fontWeight: '500' },
    statRest: {
      color: card.textMuted,
      fontSize: 14,
      fontVariant: ['tabular-nums'],
      fontWeight: '500'
    },
    statValue: { color: tokens.text.primary, fontWeight: '700' },
    track: { backgroundColor: card.track, borderRadius: 3, height: 6, overflow: 'hidden' },
    bar: { borderRadius: 3, height: 6 },
    questsLine: {
      alignItems: 'center',
      borderTopColor: card.divider,
      borderTopWidth: 1,
      flexDirection: 'row',
      gap: space.md,
      marginTop: space.lg,
      minHeight: 48,
      paddingTop: space.md
    },
    circles: { flexDirection: 'row' },
    questCircle: {
      alignItems: 'center',
      backgroundColor: tokens.background.surfaceRaised,
      borderColor: button.fill,
      borderRadius: CIRCLE / 2,
      borderWidth: 1.5,
      height: CIRCLE,
      justifyContent: 'center',
      overflow: 'hidden',
      width: CIRCLE
    },
    questPin: { borderRadius: 4, height: 8, width: 8 },
    overlap: { marginLeft: -12 },
    moreCircle: { backgroundColor: button.ink },
    moreText: { color: button.fill, fontSize: 13, fontWeight: '700' },
    questsCopy: {
      borderLeftColor: card.divider,
      borderLeftWidth: 1,
      flex: 1,
      paddingLeft: space.md
    },
    turf: {
      backgroundColor: tokens.background.surface,
      borderColor: card.border,
      borderRadius: radius.sheet,
      borderWidth: 1,
      marginBottom: space.lg,
      overflow: 'hidden'
    },
    fill: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    turfBody: { gap: space.md, justifyContent: 'space-between', minHeight: 212, padding: space.lg },
    score: { gap: space.sm, width: '58%' },
    turfUnder: { color: tokens.text.primary, fontSize: 15, fontWeight: '500' },
    // Wraps rather than overlaps at large text sizes.
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    pill: {
      alignItems: 'center',
      backgroundColor: solidRaised,
      borderColor: card.border,
      borderRadius: radius.pill,
      borderWidth: 1,
      flexDirection: 'row',
      gap: space.sm,
      minHeight: 40,
      paddingHorizontal: space.md
    },
    pillLabel: { color: card.textMuted, fontSize: 13, fontWeight: '500' },
    pillValue: {
      color: tokens.text.primary,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    },
    claim: {
      alignItems: 'center',
      backgroundColor: button.fill,
      borderRadius: radius.pill,
      justifyContent: 'center',
      marginBottom: space.lg,
      marginHorizontal: space.lg,
      minHeight: 48
    },
    claimText: { color: button.ink, fontSize: 15, fontWeight: '700' },
    credit: {
      alignSelf: 'flex-end',
      backgroundColor: 'transparent',
      color: card.textMuted,
      marginRight: space.md,
      marginTop: -space.sm,
      paddingBottom: space.sm
    },
    friends: { gap: space.md, padding: space.lg },
    friendRank: {
      color: card.textMuted,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      minWidth: 18
    },
    start: {
      alignItems: 'center',
      backgroundColor: button.fill,
      borderRadius: radius.pill,
      flexDirection: 'row',
      gap: space.md,
      justifyContent: 'center',
      minHeight: 60,
      paddingHorizontal: space.lg,
      paddingVertical: space.md
    },
    startLabel: { color: button.ink, flexShrink: 1, fontSize: 20, fontWeight: '700' },
    sectionTitle: {
      color: tokens.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.4,
      marginBottom: space.sm
    },
    linkSlot: { marginBottom: space.md },
    link: { padding: space.lg },
    linkIcon: {
      alignItems: 'center',
      backgroundColor: card.selected,
      borderRadius: 20,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    pressed: { opacity: 0.75 }
  });
