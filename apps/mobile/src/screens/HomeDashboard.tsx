import { useMemo, type ComponentProps, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { type SemanticTokens, radius, space } from '@runsphere/ui';
import { CrewAvatar } from '../components/CrewMascot';
import { GlassCard } from '../components/GlassCard';
import { NavigationIcon } from '../components/NavigationIcon';
import { PixelLabel } from '../components/PixelLabel';
import { Text } from '../components/Text';
import { pickedCrew } from '../crew';
import type { GlassPalette } from '../theme/glass';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';
import questWaterfront from '../../assets/quest-waterfront.jpg';
import type { ActiveDaysPresentation, DashboardTile } from './home-dashboard-model';
import type { WeeklyGoalMetric } from './home-state';

type IconName = ComponentProps<typeof NavigationIcon>['name'];

function useHome() {
  const { tokens } = useAppTheme();
  const glass = useGlass();
  const styles = useMemo(() => createStyles(tokens, glass), [tokens, glass]);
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
              style={[styles.dayLetter, day.today && styles.dayStrong]}
            >
              {day.letter}
            </Text>
          )}
          {day.date !== undefined && (
            <Text maxFontSizeMultiplier={1.3} style={styles.dayDate}>
              {day.date}
            </Text>
          )}
          <View style={[styles.dot, day.active && styles.activeDot]} />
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

/**
 * The week in one card. Every part appears only once its number is known: no
 * goal, no ring; no answer yet, no stat.
 */
export function WeekCard({
  tiles,
  goal,
  stats,
  onOpenGoal,
  children
}: {
  tiles: readonly DashboardTile[];
  goal: WeeklyGoalMetric | undefined;
  stats: readonly { readonly label: string; readonly value: string }[];
  onOpenGoal: () => void;
  /** What to do when the week couldn't load. */
  children?: ReactNode;
}) {
  const { styles } = useHome();
  const distance = tiles.find((tile) => tile.key === 'distance');
  const time = tiles.find((tile) => tile.key === 'active-minutes');
  const progressLabel = goal && `${goal.actual} / ${goal.goal}`;
  const shown = [
    ...(time ? [{ label: time.label, value: `${time.value} ${time.suffix ?? ''}`.trim() }] : []),
    ...stats
  ];
  return (
    <GlassCard style={styles.weekCard}>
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
          {goal && (
            <Text style={styles.detail}>
              {goal.actual} of {goal.goal}
            </Text>
          )}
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
      {shown.length > 0 && (
        <View style={styles.stats}>
          {shown.map((stat, index) => (
            <View
              key={stat.label}
              accessible
              accessibilityLabel={`${stat.label}, ${stat.value}`}
              style={[styles.stat, index > 0 && styles.statDivider]}
            >
              <Text style={styles.statLabel}>{stat.label}</Text>
              <Text style={styles.statValue}>{stat.value}</Text>
            </View>
          ))}
        </View>
      )}
      {children}
    </GlassCard>
  );
}

const heroCells = Array.from({ length: 30 }, (_, index) => {
  const column = index % 6;
  const x = 60 + column * 24;
  const y = Math.floor(index / 6) * 28 + (column % 2) * 14;
  return `M${x - 16} ${y}l8 -14h16l8 14-8 14h-16z`;
});
const HERO_FILLED = [9, 14];

/** The screen's one gradient card. */
export function HomeTurfCard({
  points,
  onPress,
  onReviewLoop
}: {
  points: string | undefined;
  onPress: () => void;
  /** Present while a finished run has a loop waiting to be claimed. */
  onReviewLoop?: (() => void) | undefined;
}) {
  const { glass, styles } = useHome();
  const { hero } = glass;
  const action = onReviewLoop ? 'Claim your loop' : 'View map';
  return (
    <View style={styles.hero}>
      <View pointerEvents="none" style={styles.heroArt}>
        <Svg width="100%" height="100%" accessible={false}>
          <Defs>
            <LinearGradient id="home-hero" x1="0" y1="0" x2="1" y2="0.6">
              {hero.stops.map((color, index) => (
                <Stop key={color} offset={index / (hero.stops.length - 1)} stopColor={color} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#home-hero)" />
        </Svg>
      </View>
      {/* Decorative illustration, independent of the runner's actual claims. */}
      <View pointerEvents="none" style={styles.heroCells}>
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 174 140"
          preserveAspectRatio="xMaxYMid slice"
          accessible={false}
        >
          {heroCells.map((cell, index) => (
            <Path
              key={cell}
              d={cell}
              // A tint, not solid ink: a long score runs over these.
              fill={HERO_FILLED.includes(index) ? hero.line : 'none'}
              stroke={hero.line}
              strokeWidth={1}
            />
          ))}
        </Svg>
      </View>
      {points === undefined ? (
        <Text accessibilityRole="header" style={styles.heroTitle}>
          Turf
        </Text>
      ) : (
        <View accessible accessibilityLabel={`${points} Turf points this season`}>
          <PixelLabel text="Turf points" color={hero.ink} />
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.heroPoints}>
            {points}
          </Text>
        </View>
      )}
      <View style={styles.heroFoot}>
        {/* Read out with the points above. */}
        <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.heroDetail}>
          {points === undefined ? '' : 'this season'}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action}
          onPress={onReviewLoop ?? onPress}
          style={({ pressed }) => [styles.heroAction, pressed && styles.pressed]}
        >
          <Text style={styles.heroActionText}>{action}</Text>
        </Pressable>
      </View>
    </View>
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

export function QuestCard({
  title,
  detail,
  onPress
}: {
  title: string;
  detail: string;
  onPress: () => void;
}) {
  const { tokens, styles } = useHome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.linkSlot, pressed && styles.pressed]}
    >
      <GlassCard style={styles.quest}>
        <Image accessible={false} source={questWaterfront} style={styles.questImage} />
        <View style={[styles.row, styles.link]}>
          <View style={styles.copy}>
            <Text style={styles.questTitle}>{title}</Text>
            <Text style={styles.detail}>{detail}</Text>
          </View>
          <NavigationIcon name="chevron" color={tokens.text.primary} size={20} />
        </View>
      </GlassCard>
    </Pressable>
  );
}

const createStyles = (tokens: SemanticTokens, { card, hero, button }: GlassPalette) =>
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
    today: { backgroundColor: card.selected },
    dayLetter: { color: card.textMuted, fontSize: 13, fontWeight: '500' },
    dayStrong: { color: tokens.text.primary, fontWeight: '700' },
    dayDate: {
      color: tokens.text.primary,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    },
    dot: { borderRadius: 4, height: 8, width: 8 },
    activeDot: {
      backgroundColor: tokens.brand.lime,
      borderColor: tokens.text.accent,
      borderWidth: 1
    },
    // Holds its place while the week loads, so what follows doesn't jump.
    weekCard: { marginBottom: space.lg, minHeight: 148, padding: space.xl },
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
    stats: {
      borderTopColor: card.divider,
      borderTopWidth: 1,
      flexDirection: 'row',
      marginTop: space.lg,
      paddingTop: space.lg
    },
    stat: { flex: 1, gap: space.xxs },
    statDivider: { borderLeftColor: card.divider, borderLeftWidth: 1, paddingLeft: space.md },
    statLabel: { color: card.textMuted, fontSize: 13, fontWeight: '500' },
    statValue: {
      color: tokens.text.primary,
      fontSize: 20,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    },
    hero: {
      borderRadius: radius.sheet,
      justifyContent: 'center',
      marginBottom: space.lg,
      minHeight: 148,
      overflow: 'hidden',
      padding: space.xl
    },
    heroArt: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    heroCells: { bottom: 0, position: 'absolute', right: 0, top: 0, width: '55%' },
    heroTitle: { color: hero.ink, fontSize: 28, fontWeight: '700' },
    heroPoints: {
      color: hero.ink,
      fontSize: 56,
      fontVariant: ['tabular-nums'],
      fontWeight: '600',
      letterSpacing: -1.5
    },
    // Wraps rather than overlaps at large text sizes.
    heroFoot: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: space.sm,
      justifyContent: 'space-between'
    },
    heroDetail: { color: hero.inkMuted, fontSize: 14, fontWeight: '500' },
    heroAction: {
      alignItems: 'center',
      backgroundColor: hero.ink,
      borderRadius: radius.pill,
      justifyContent: 'center',
      minHeight: 48,
      paddingHorizontal: space.xl
    },
    heroActionText: { color: hero.onInk, fontSize: 15, fontWeight: '700' },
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
    quest: { overflow: 'hidden' },
    questImage: { height: 150, width: '100%' },
    questTitle: { color: tokens.text.primary, fontSize: 20, fontWeight: '700' },
    pressed: { opacity: 0.75 }
  });
