import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { View as NativeView } from 'react-native';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import { Skeleton } from '../components/Skeleton';
import { Icon } from '../components/Icon';
import { space } from '@runsphere/ui';
import Svg, { Circle, Path } from 'react-native-svg';
import type { RunLogItem } from '@runsphere/contracts';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { failureMessage } from '../failure-copy';
import { runCard, runLogEmptyCopy, runWeeks, type RunCard } from './run-log-model';
import type { Rect } from './run-detail-model';
import { TEXT_TAP_SLOP } from '../components/touch';
import { PrimaryButton } from '../components/primitives';

/** One page as either endpoint returns it; `visible` is absent on your own log. */
export interface RunLogPage {
  visible?: boolean;
  data: RunLogItem[];
  nextCursor: string | null;
}

/**
 * The Runs section of a profile (M9 9.15), yours or someone else's. Cards are
 * grouped by week and draw the route as a small SVG line, not a map per row,
 * so a long log stays light. "Show more" loads the next 20.
 *
 * Your own overview shows just the latest run. Opening Run log reuses the
 * fetched first page and reveals the rest in weeks.
 */
export function RunLogSection({
  load,
  initialPage,
  owner,
  preview = false,
  flush = false,
  emptyAction,
  onCleared,
  onOpenRun
}: {
  load: (cursor?: string) => Promise<RunLogPage>;
  initialPage?: RunLogPage | undefined;
  owner: boolean;
  /** Show the latest run until the runner opens the full log. */
  preview?: boolean;
  /** The host spaces its sections itself (Profile), so no header margins here. */
  flush?: boolean;
  /** The one thing to do when the runner's own log is empty. */
  emptyAction?: { label: string; onPress: () => void };
  /** Subscribes to the host dropping its runs: every loaded page goes, and the first loads again. */
  onCleared?: (listener: () => void) => () => void;
  /**
   * Opens the run's detail (9.16), with where the card is on screen so the
   * detail can grow out of it (9.17). Without it, cards aren't tappable.
   */
  onOpenRun?: (
    item: RunLogItem,
    origin: Rect | undefined,
    measureOrigin: () => Promise<Rect | undefined>,
    /** Drops the run from this list once it is deleted from its detail. */
    onDeleted: () => void
  ) => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const [items, setItems] = useState<RunLogItem[]>(initialPage?.data ?? []);
  const [cursor, setCursor] = useState(initialPage?.nextCursor ?? null);
  const [visible, setVisible] = useState(initialPage?.visible ?? true);
  const [state, setState] = useState<'loading' | 'ready' | 'more' | 'failed'>(
    initialPage ? 'ready' : 'loading'
  );
  const hasInitialPage = useRef(Boolean(initialPage));
  const [failure, setFailure] = useState<unknown>();
  const generation = useRef(0);

  const fetchPage = useCallback(
    async (after?: string, keepVisible = false) => {
      const mine = ++generation.current;
      if (!keepVisible) setState(after ? 'more' : 'loading');
      try {
        const page = await load(after);
        if (mine !== generation.current) return;
        setItems((previous) => (after ? [...previous, ...page.data] : page.data));
        setCursor(page.nextCursor);
        setVisible(page.visible ?? true);
        setState('ready');
      } catch (error) {
        if (mine !== generation.current) return;
        setFailure(error);
        setState('failed');
      }
    },
    [load]
  );

  useEffect(() => {
    void fetchPage(undefined, hasInitialPage.current);
    return () => {
      generation.current += 1;
    };
  }, [fetchPage]);

  // A watch import or disconnect can finish while this list is showing (B128).
  useEffect(
    () =>
      onCleared?.(() => {
        setItems([]);
        setCursor(null);
        void fetchPage();
      }),
    [fetchPage, onCleared]
  );

  const weeks = useMemo(() => runWeeks(items), [items]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const [expanded, setExpanded] = useState(!preview);
  const collapsed = preview && !expanded;
  const latest = collapsed && items[0] ? runCard(items[0]) : undefined;
  const seeMore = () => {
    setExpanded(true);
    if (cursor && state === 'ready') void fetchPage(cursor);
  };
  const renderCard = (card: RunCard) => (
    <RunLogCard
      key={card.id}
      card={card}
      compact={collapsed}
      {...(onOpenRun
        ? {
            onPress: (origin, measure) =>
              onOpenRun(byId.get(card.id)!, origin, measure, () =>
                setItems((previous) => previous.filter((item) => item.id !== card.id))
              )
          }
        : {})}
    />
  );

  // A public profile may have no visible cards. Reserve just the privacy row
  // until the first page arrives so the sheet doesn't expand and collapse.
  if (!owner && state === 'loading' && items.length === 0) {
    return (
      <View
        accessible
        accessibilityLabel="Loading runs"
        accessibilityState={{ busy: true }}
        style={{ paddingVertical: space.xl }}
      >
        <Skeleton width="42%" height={17} />
      </View>
    );
  }
  if (!owner && state === 'ready' && !visible) {
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingVertical: space.xl
        }}
      >
        <Icon name="eye-off" color={tokens.text.secondary} size={18} />
        <Text style={styles.muted}>{runLogEmptyCopy(false, false)}</Text>
      </View>
    );
  }
  return (
    <View accessibilityLabel="Runs" style={flush && styles.profileSection}>
      <View style={[styles.sectionHeader, flush && styles.sectionHeaderFlush]}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {collapsed ? 'Latest run' : 'Runs'}
        </Text>
        {preview && (items.length > 1 || cursor) && (
          <Pressable
            hitSlop={TEXT_TAP_SLOP}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={collapsed ? seeMore : () => setExpanded(false)}
          >
            <Text style={styles.link}>{collapsed ? 'Run log' : 'Show latest'}</Text>
          </Pressable>
        )}
      </View>
      {state === 'loading' && items.length === 0 ? <RunCardSkeleton /> : null}
      {state === 'failed' ? (
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          onPress={() => void fetchPage()}
        >
          <Text style={styles.muted}>
            {`${failureMessage(failure, "Couldn't load runs.")} Tap to try again.`}
          </Text>
        </Pressable>
      ) : null}
      {state === 'ready' && items.length === 0 ? (
        emptyAction ? (
          <View style={[styles.card, styles.emptyCard]}>
            <Text style={styles.emptyCardText}>{runLogEmptyCopy(owner, visible)}</Text>
            <PrimaryButton label={emptyAction.label} onPress={emptyAction.onPress} compact />
          </View>
        ) : (
          <Text style={styles.muted}>{runLogEmptyCopy(owner, visible)}</Text>
        )
      ) : null}
      {latest ? renderCard(latest) : null}
      {collapsed
        ? null
        : weeks.map((week) => (
            <View key={week.weekStart}>
              <Text accessibilityRole="header" style={styles.runWeekTitle}>
                {week.title.toUpperCase()}
              </Text>
              {week.cards.map(renderCard)}
            </View>
          ))}
      {!collapsed && cursor && state !== 'loading' ? (
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          disabled={state === 'more'}
          accessibilityLabel={state === 'more' ? 'Loading more runs' : 'Show more runs'}
          accessibilityState={{ disabled: state === 'more', busy: state === 'more' }}
          onPress={() => void fetchPage(cursor)}
        >
          {/* Also where "Run log" shows its wait: it expands the list and loads
              the next page here. */}
          <View style={styles.runLoadMore}>
            {state === 'more' ? (
              <ActivityIndicator size="small" color={tokens.text.accent} />
            ) : null}
            <Text style={styles.textButton}>
              {state === 'more' ? 'Loading more runs…' : 'Show more'}
            </Text>
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

export function RunCardSkeleton() {
  const styles = useAppStyles();
  return (
    <View
      accessible
      accessibilityLabel="Loading runs"
      accessibilityState={{ busy: true }}
      style={styles.runCard}
    >
      <Skeleton width={64} height={64} />
      <View style={[styles.flexCopy, { gap: space.xs }]}>
        <Skeleton width="48%" height={12} />
        <Skeleton width="84%" height={16} />
        <Skeleton width="62%" height={12} />
      </View>
    </View>
  );
}

/** The card's rectangle in the window, or undefined if it isn't laid out. */
const measure = (view: NativeView | null): Promise<Rect | undefined> =>
  new Promise((resolve) => {
    if (!view?.measureInWindow) return resolve(undefined);
    view.measureInWindow((x, y, width, height) =>
      resolve(width > 0 && height > 0 ? { x, y, width, height } : undefined)
    );
  });

function RunLogCard({
  card,
  compact,
  onPress
}: {
  card: RunCard;
  compact: boolean;
  onPress?: (origin: Rect | undefined, measureOrigin: () => Promise<Rect | undefined>) => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const ref = useRef<NativeView>(null);
  const body = (
    <>
      <View style={!compact ? styles.runThumb : undefined}>
        {card.thumbnail ? (
          <Svg width={64} height={64} viewBox="0 0 64 64" accessible={false}>
            <Path
              d={card.thumbnail.path}
              stroke={compact ? tokens.text.accent : tokens.action.primary}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <Circle
              cx={card.thumbnail.start[0]}
              cy={card.thumbnail.start[1]}
              r={3}
              fill={tokens.status.success}
            />
            <Circle
              cx={card.thumbnail.finish[0]}
              cy={card.thumbnail.finish[1]}
              r={3}
              fill={tokens.text.primary}
            />
          </Svg>
        ) : null}
      </View>
      <View style={styles.flexCopy}>
        {compact ? (
          <>
            <Text style={styles.runCardStats}>{card.when}</Text>
            <Text
              style={styles.runCardMeta}
            >{`${card.distance} · ${card.time} · ${card.pace}`}</Text>
            {card.result && <Text style={styles.runCardMeta}>{card.result}</Text>}
          </>
        ) : (
          <>
            <Text style={styles.runCardWhen}>
              {card.badge ? `${card.when} · ${card.badge}` : card.when}
            </Text>
            <Text style={styles.runCardStats}>{`${card.distance} · ${card.time}`}</Text>
            <Text style={styles.runCardMeta}>
              {card.result ? `${card.pace} · ${card.result}` : card.pace}
            </Text>
          </>
        )}
        {card.source ? <Text style={styles.runCardMeta}>{card.source}</Text> : null}
      </View>
    </>
  );
  return onPress ? (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={card.accessibilityLabel}
      onPress={() => {
        const again = () => measure(ref.current);
        void again().then((origin) => onPress(origin, again));
      }}
      style={styles.runCard}
    >
      {body}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={card.accessibilityLabel} style={styles.runCard}>
      {body}
    </View>
  );
}
