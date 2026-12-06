import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { View as NativeView } from 'react-native';
import { Pressable, View } from 'react-native';
import { Text } from '../components/Text';
import { Skeleton } from '../components/Skeleton';
import { space } from '@runsphere/ui';
import Svg, { Circle, Path } from 'react-native-svg';
import type { RunLogItem } from '@runsphere/contracts';
import { useAppStyles } from '../components/styles';
import { useAppTheme } from '../theme/theme';
import { failureMessage } from '../failure-copy';
import { runLogEmptyCopy, runWeeks, type RunCard } from './run-log-model';
import { ADD_RUN_FROM_FILE, RUN_FILE_NOTE, type RunFileOutcome } from './run-import-model';
import type { Rect } from './run-detail-model';
import { TEXT_TAP_SLOP } from '../components/touch';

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
 */
export function RunLogSection({
  load,
  initialPage,
  owner,
  onOpenRun,
  onAddFromFile
}: {
  load: (cursor?: string) => Promise<RunLogPage>;
  initialPage?: RunLogPage | undefined;
  owner: boolean;
  /**
   * Adding a run from a file (ADR-0020), on your own Runs only. Absent while
   * wearables are held back.
   */
  onAddFromFile?: () => Promise<RunFileOutcome>;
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

  const weeks = useMemo(() => runWeeks(items), [items]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Exclude<RunFileOutcome, { kind: 'canceled' }>>();
  const addFromFile = async () => {
    if (!onAddFromFile || adding) return;
    setAdding(true);
    setAdded(undefined);
    try {
      const outcome = await onAddFromFile();
      if (outcome.kind === 'canceled') return;
      setAdded(outcome);
      if (outcome.kind === 'added') await fetchPage();
    } finally {
      setAdding(false);
    }
  };

  return (
    <View accessibilityLabel="Runs">
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          Runs
        </Text>
      </View>
      {owner && onAddFromFile ? (
        <View>
          <Pressable
            hitSlop={TEXT_TAP_SLOP}
            accessibilityRole="button"
            accessibilityState={{ busy: adding, disabled: adding }}
            disabled={adding}
            onPress={() => void addFromFile()}
          >
            <Text style={styles.link}>{adding ? 'Adding your run…' : ADD_RUN_FROM_FILE}</Text>
          </Pressable>
          <Text style={styles.rowDetail}>{RUN_FILE_NOTE}</Text>
        </View>
      ) : null}
      {added ? (
        <View
          style={[styles.notice, ...(added.kind === 'failed' ? [styles.warningNotice] : [])]}
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.noticeIcon}>{added.kind === 'failed' ? '!' : '✓'}</Text>
          <View style={styles.flexCopy}>
            <Text style={styles.noticeCopy}>{added.message}</Text>
          </View>
        </View>
      ) : null}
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
        <Text style={styles.muted}>{runLogEmptyCopy(owner, visible)}</Text>
      ) : null}
      {weeks.map((week) => (
        <View key={week.weekStart}>
          <Text accessibilityRole="header" style={styles.runWeekTitle}>
            {week.title.toUpperCase()}
          </Text>
          {week.cards.map((card) => (
            <RunLogCard
              key={card.id}
              card={card}
              {...(onOpenRun
                ? {
                    onPress: (origin, measure) =>
                      onOpenRun(byId.get(card.id)!, origin, measure, () =>
                        setItems((previous) => previous.filter((item) => item.id !== card.id))
                      )
                  }
                : {})}
            />
          ))}
        </View>
      ))}
      {cursor && state !== 'loading' ? (
        <Pressable
          hitSlop={TEXT_TAP_SLOP}
          accessibilityRole="button"
          disabled={state === 'more'}
          onPress={() => void fetchPage(cursor)}
        >
          <Text style={styles.textButton}>{state === 'more' ? 'Loading…' : 'Show more'}</Text>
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
  onPress
}: {
  card: RunCard;
  onPress?: (origin: Rect | undefined, measureOrigin: () => Promise<Rect | undefined>) => void;
}) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const ref = useRef<NativeView>(null);
  const body = (
    <>
      <View style={styles.runThumb}>
        {card.thumbnail ? (
          <Svg width={64} height={64} viewBox="0 0 64 64" accessible={false}>
            <Path
              d={card.thumbnail.path}
              stroke={tokens.action.primary}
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
        <Text style={styles.runCardWhen}>
          {card.badge ? `${card.when} · ${card.badge}` : card.when}
        </Text>
        <Text style={styles.runCardStats}>{`${card.distance} · ${card.time}`}</Text>
        <Text style={styles.runCardMeta}>
          {card.result ? `${card.pace} · ${card.result}` : card.pace}
        </Text>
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
