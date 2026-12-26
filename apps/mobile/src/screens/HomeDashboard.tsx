import { useMemo, type ComponentProps, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';
import { CrewAvatar } from '../components/CrewMascot';
import { Icon } from '../components/Icon';
import { pickedCrew } from '../crew';
import { NavigationIcon } from '../components/NavigationIcon';
import Svg, { Path } from 'react-native-svg';
import { type SemanticTokens, radius, space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import questWaterfront from '../../assets/quest-waterfront.jpg';
import type { ActiveDaysPresentation, DashboardTile } from './home-dashboard-model';
import type { WeeklyGoalMetric } from './home-state';

type IconName = ComponentProps<typeof NavigationIcon>['name'];

function useHome() {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  return { tokens, styles };
}

export function HomeHeader({
  initials,
  avatarKey,
  unreadLabel,
  onOpenNotifications,
  onOpenProfile
}: {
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
      <View style={styles.headerTop}>
        <Text accessibilityRole="header" style={styles.screenTitle}>
          Home
        </Text>
        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={unreadLabel ?? 'Notifications'}
            onPress={onOpenNotifications}
            style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
          >
            <NavigationIcon name="bell" color={tokens.text.primary} />
            {unreadLabel && <View style={styles.badge} />}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open your profile"
            onPress={onOpenProfile}
            style={({ pressed }) => [styles.avatar, pressed && styles.pressed]}
          >
            {character ? (
              <CrewAvatar character={character} size={44} />
            ) : (
              <>
                <Svg
                  width={48}
                  height={48}
                  viewBox="0 0 48 48"
                  style={styles.avatarShape}
                  accessible={false}
                >
                  <Path
                    d="M24 2 43 13v22L24 46 5 35V13Z"
                    fill={tokens.background.surface}
                    stroke={tokens.border.strong}
                    strokeWidth={1.5}
                    strokeLinejoin="round"
                  />
                </Svg>
                <Text style={styles.title}>{initials}</Text>
              </>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

export function HomeStartButton({ onPress }: { onPress: () => void }) {
  const { tokens, styles } = useHome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Start a run"
      onPress={onPress}
      style={({ pressed }) => [styles.start, pressed && styles.pressed]}
    >
      <NavigationIcon name="runner" color={tokens.text.onSelected} size={26} />
      <Text style={styles.startLabel}>Start a run</Text>
    </Pressable>
  );
}

const turfCells = Array.from({ length: 30 }, (_, index) => {
  const column = index % 6;
  const x = 60 + column * 24;
  const y = Math.floor(index / 6) * 28 + (column % 2) * 14;
  return `M${x - 16} ${y}l8 -14h16l8 14-8 14h-16z`;
});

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
  const { tokens, styles } = useHome();
  return (
    <View style={styles.turf}>
      {/* Decorative illustration, independent of the runner's actual claims. */}
      <View pointerEvents="none" style={styles.turfArt}>
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 174 140"
          preserveAspectRatio="xMidYMid slice"
          accessible={false}
        >
          <Path
            d="M0 18C48 27 89 54 78 83C70 105 43 116 35 140 M0 10C58 19 105 52 91 86C80 111 56 124 48 140 M30 0L26 25 M63 0L45 34 M97 0L63 45 M125 0L76 58 M136 35L81 74 M137 76L74 92 M100 122L63 105 M77 140L46 123"
            fill="none"
            stroke={tokens.border.strong}
            opacity={0.5}
            strokeWidth={2}
          />
          {turfCells.map((cell, index) => (
            <Path
              key={cell}
              d={cell}
              fill={index === 15 || index === 20 ? tokens.brand.lime : 'none'}
              stroke={index === 15 || index === 20 ? tokens.text.accent : tokens.border.strong}
              opacity={index === 15 || index === 20 ? 1 : 0.45}
              strokeWidth={index === 15 || index === 20 ? 2 : 1}
            />
          ))}
        </Svg>
      </View>
      <View style={styles.turfCopy}>
        {points === undefined ? (
          <Text accessibilityRole="header" style={styles.turfTitle}>
            Turf
          </Text>
        ) : (
          <View accessible accessibilityLabel={`${points} Turf points this season`}>
            <Text style={styles.turfPoints}>{points}</Text>
            <Text style={styles.turfDetail}>Turf points this season</Text>
          </View>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={onReviewLoop ? 'Claim your loop' : 'View map'}
        onPress={onReviewLoop ?? onPress}
        style={({ pressed }) => [styles.turfAction, pressed && styles.pressed]}
      >
        <NavigationIcon name={onReviewLoop ? 'flag' : 'map'} color={tokens.text.accent} size={22} />
        <Text style={[styles.title, styles.copy]}>
          {onReviewLoop ? 'Claim your loop' : 'View map'}
        </Text>
        <NavigationIcon name="chevron" color={tokens.text.primary} size={20} />
      </Pressable>
    </View>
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

function CardIcon({ name }: { name: IconName }) {
  const { tokens, styles } = useHome();
  return (
    <View style={styles.cardIcon}>
      <NavigationIcon name={name} color={tokens.text.secondary} size={24} />
    </View>
  );
}

export function HomeLinkRow({
  icon,
  title,
  detail,
  questImage,
  accessibilityLabel,
  onPress
}: {
  icon: IconName;
  title: string;
  detail?: ReactNode;
  questImage?: boolean;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  const { tokens, styles } = useHome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.card, styles.row, pressed && styles.pressed]}
    >
      {questImage ? (
        <Image accessible={false} source={questWaterfront} style={styles.questImage} />
      ) : (
        <CardIcon name={icon} />
      )}
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        {detail && <Text style={styles.detail}>{detail}</Text>}
      </View>
      <NavigationIcon name="chevron" color={tokens.text.secondary} size={20} />
    </Pressable>
  );
}

export function ActiveDaysCard({ card }: { card: ActiveDaysPresentation }) {
  const { tokens, styles } = useHome();
  return (
    <View accessible accessibilityLabel={card.accessibilityLabel} style={styles.days}>
      <Text style={styles.daysLabel}>{card.label}</Text>
      <View style={styles.week}>
        {card.days.map((day) => (
          <View key={day.index} style={styles.day}>
            <View
              style={[styles.dot, day.active && styles.activeDot, day.today && styles.todayDot]}
            >
              {day.active && <Icon name="check" color={tokens.text.onSelected} size={14} />}
            </View>
            {day.letter && (
              <Text
                maxFontSizeMultiplier={1.5}
                style={[styles.dayLetter, day.today && styles.todayLetter]}
              >
                {day.letter}
              </Text>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

const statIcons = {
  distance: 'pin',
  'active-minutes': 'timer'
} as const satisfies Record<DashboardTile['key'], IconName>;

export function DashboardGrid({ tiles }: { tiles: readonly DashboardTile[] }) {
  const { tokens, styles } = useHome();
  if (!tiles.length) return null;
  return (
    <View style={styles.grid}>
      {tiles.map((tile, index) => (
        <View key={tile.key} style={[styles.tile, index > 0 && styles.tileDivider]}>
          <NavigationIcon name={statIcons[tile.key]} color={tokens.text.secondary} size={23} />
          <View style={styles.copy}>
            <Text style={styles.value}>
              {tile.value}
              {tile.suffix && <Text style={styles.unit}> {tile.suffix}</Text>}
            </Text>
            <Text style={styles.detail}>{tile.label}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export function WeeklyGoalCard({
  metric,
  onPress
}: {
  metric: WeeklyGoalMetric;
  onPress: () => void;
}) {
  const { tokens, styles } = useHome();
  const progressLabel = `${metric.actual} / ${metric.goal}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`This week's goal. ${metric.label}: ${progressLabel}, ${metric.progress}%.`}
      onPress={onPress}
      style={({ pressed }) => [styles.goal, pressed && styles.pressed]}
    >
      <View style={styles.row}>
        <NavigationIcon name="locate" color={tokens.text.secondary} size={24} />
        <View style={styles.copy}>
          <Text style={styles.title}>Weekly goal</Text>
          <Text style={styles.detail}>{progressLabel}</Text>
        </View>
        <Text style={styles.percent}>{metric.progress}%</Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Weekly goal progress"
        accessibilityValue={{ min: 0, max: 100, now: metric.progress, text: progressLabel }}
        style={styles.track}
      >
        <View style={[styles.fill, { width: `${metric.progress}%` }]} />
      </View>
    </Pressable>
  );
}

const createStyles = (tokens: SemanticTokens) =>
  StyleSheet.create({
    header: {
      gap: space.sm,
      marginBottom: space.lg
    },
    headerTop: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: space.md,
      justifyContent: 'space-between'
    },
    copy: { flex: 1, minWidth: 0 },
    headerActions: { flexDirection: 'row', gap: space.sm },
    turf: {
      backgroundColor: tokens.background.surfaceRaised,
      borderColor: tokens.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      marginBottom: space.md,
      overflow: 'hidden'
    },
    turfArt: { bottom: 52, position: 'absolute', right: 0, top: 0, width: '55%' },
    turfCopy: { justifyContent: 'center', minHeight: 104, padding: space.lg, paddingRight: '45%' },
    turfTitle: { color: tokens.text.primary, fontSize: 24, fontWeight: '700' },
    turfPoints: {
      color: tokens.text.primary,
      fontSize: 40,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    },
    turfDetail: { color: tokens.text.secondary, fontSize: 14, fontWeight: '500' },
    turfAction: {
      alignItems: 'center',
      backgroundColor: tokens.background.surfaceRaised,
      borderTopColor: tokens.border.subtle,
      borderTopWidth: 1,
      flexDirection: 'row',
      gap: space.md,
      minHeight: 52,
      paddingHorizontal: space.lg
    },
    screenTitle: {
      color: tokens.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.4
    },
    headerButton: {
      alignItems: 'center',
      backgroundColor: tokens.background.surface,
      borderColor: tokens.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 1,
      height: 48,
      justifyContent: 'center',
      width: 48
    },
    avatar: { width: 48, height: 48, justifyContent: 'center', alignItems: 'center' },
    avatarShape: { position: 'absolute' },
    badge: {
      backgroundColor: tokens.brand.lime,
      borderColor: tokens.background.surface,
      borderRadius: radius.sm,
      borderWidth: 1,
      height: 10,
      position: 'absolute',
      right: 9,
      top: 8,
      width: 10
    },
    start: {
      alignItems: 'center',
      // The one lime button: starting a run (ADR-0025).
      backgroundColor: tokens.brand.lime,
      borderRadius: radius.pill,
      flexDirection: 'row',
      gap: space.md,
      justifyContent: 'center',
      minHeight: 56,
      paddingHorizontal: space.lg,
      paddingVertical: space.md
    },
    startLabel: { color: tokens.text.onSelected, fontSize: 20, fontWeight: '700' },
    sectionTitle: {
      color: tokens.text.primary,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.4,
      marginBottom: space.sm
    },
    card: {
      backgroundColor: tokens.background.surfaceRaised,
      borderColor: tokens.border.subtle,
      borderRadius: radius.card,
      borderWidth: 1,
      marginBottom: space.md,
      paddingHorizontal: space.md,
      paddingVertical: space.md
    },
    row: { alignItems: 'center', flexDirection: 'row', gap: space.md, minHeight: 42 },
    cardIcon: {
      alignItems: 'center',
      backgroundColor: tokens.background.surfaceInset,
      borderRadius: radius.control,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    title: { color: tokens.text.primary, fontSize: 15, fontWeight: '700' },
    detail: { color: tokens.text.secondary, fontSize: 14, fontWeight: '500' },
    grid: { flexDirection: 'row' },
    tile: {
      alignItems: 'center',
      flex: 1,
      flexDirection: 'row',
      gap: space.sm,
      minHeight: 56,
      paddingHorizontal: space.sm
    },
    tileDivider: { borderLeftColor: tokens.border.subtle, borderLeftWidth: 1 },
    value: {
      color: tokens.text.primary,
      fontSize: 24,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      letterSpacing: -0.3
    },
    unit: { color: tokens.text.secondary, fontSize: 14, fontWeight: '700' },
    questImage: { width: '40%', aspectRatio: 1.9, borderRadius: radius.control },
    days: {
      borderTopColor: tokens.border.subtle,
      borderTopWidth: 1,
      gap: space.md,
      marginTop: space.md,
      paddingTop: space.md
    },
    daysLabel: {
      color: tokens.text.primary,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      textAlign: 'center'
    },
    week: { flexDirection: 'row', justifyContent: 'space-between' },
    day: { alignItems: 'center', flex: 1, gap: space.xs },
    dot: {
      alignItems: 'center',
      borderColor: tokens.border.strong,
      borderRadius: radius.pill,
      borderWidth: 1,
      height: 26,
      justifyContent: 'center',
      width: 26
    },
    activeDot: { backgroundColor: tokens.brand.lime, borderColor: tokens.brand.lime },
    todayDot: { borderColor: tokens.text.accent, borderWidth: 2 },
    dayLetter: { color: tokens.text.secondary, fontSize: 13, fontWeight: '500' },
    todayLetter: { color: tokens.text.primary, fontWeight: '700' },
    goal: {
      borderTopColor: tokens.border.subtle,
      borderTopWidth: 1,
      marginTop: space.md,
      paddingTop: space.md
    },
    percent: {
      color: tokens.text.primary,
      fontSize: 15,
      fontVariant: ['tabular-nums'],
      fontWeight: '700'
    },
    track: {
      backgroundColor: tokens.background.surfaceInset,
      borderRadius: radius.pill,
      height: 8,
      marginTop: space.md,
      overflow: 'hidden'
    },
    fill: { backgroundColor: tokens.brand.lime, borderRadius: radius.pill, height: '100%' },
    pressed: { opacity: 0.75 }
  });
