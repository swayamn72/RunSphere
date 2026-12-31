import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { radius, space } from '@runsphere/ui';
import { FAILURE_COPY } from '../failure-copy';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import type { MyQuest, QuestSummary } from '@runsphere/contracts';
import type { MobileApiClient } from '../api-client';
import { LoopCallout } from '../components/LoopCallout';
import { useLoopGuidance } from '../components/useLoopGuidance';
import type { LoopGuidanceCue } from '../loop-guidance';
import { Chevron } from '../components/Chevron';
import { useAppTheme } from '../theme/theme';
import { dashboardPreviewEnabled, previewTurfQuests } from './dashboard-preview';
import {
  acceptsCatalogResponse,
  catalogErrorStateFor,
  catalogStateFor,
  filterQuests,
  initialQuestFilters,
  nextCatalogRequestPlan,
  type QuestCatalogState,
  type QuestFilters
} from './explore-model';
import { questCards, questLooks, type QuestCard } from './quest-list-model';
import { QuestPictureCard } from './QuestPictureCard';
import { slopFor } from '../components/touch';

/**
 * The quest list: a picture card for each, with a mascot on it (ADR-0037). A
 * quest opens on its own map with just its stops (`QuestDetailScreen`), so
 * there is no map here.
 */
export function ExploreScreen({
  api,
  onSelectQuest,
  onStart,
  onBack,
  onSessionExpired
}: {
  api: MobileApiClient;
  onSelectQuest: (quest: QuestSummary) => void;
  onStart: () => void;
  /**
   * The quest catalogue opens over Home rather than owning a tab, so it needs
   * a way out that is not the tab bar - which is hidden while it is up.
   */
  onBack: () => void;
  onSessionExpired: () => void;
}) {
  const { tokens } = useAppTheme();
  const [quests, setQuests] = useState<readonly QuestSummary[]>([]);
  const [mine, setMine] = useState<readonly MyQuest[]>([]);
  const [catalogState, setCatalogState] = useState<QuestCatalogState>('loading');
  const [filters, setFilters] = useState<QuestFilters>(initialQuestFilters);
  const requestGeneration = useRef(0);

  // Memoised so the mount effect below can depend on it honestly. Both deps
  // are stable for the life of a signed-in session — `onSessionExpired` is a
  // `useCallback` in `App.tsx` keyed on the account — so this reloads the
  // catalog when the account changes and at no other time.
  const load = useCallback(async () => {
    const plan = nextCatalogRequestPlan(requestGeneration.current);
    requestGeneration.current = plan.generation;
    setCatalogState('loading');
    try {
      const next = dashboardPreviewEnabled ? previewTurfQuests : await api.listQuests();
      if (!acceptsCatalogResponse(plan, requestGeneration.current)) return;
      setQuests(next);
      setCatalogState(catalogStateFor(next));
    } catch (error) {
      if (!acceptsCatalogResponse(plan, requestGeneration.current)) return;
      const state = catalogErrorStateFor(error);
      if (state === 'session-expired') onSessionExpired();
      else setCatalogState(state);
    }
  }, [api, onSessionExpired]);
  // Which ones you're on or have finished. Without it the list still works, so
  // a failure says nothing.
  useEffect(() => {
    if (dashboardPreviewEnabled) return;
    let active = true;
    void api
      .listMyQuests()
      .then((result) => active && setMine(result))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);
  useEffect(() => {
    void load();
    return () => {
      requestGeneration.current += 1;
    };
  }, [load]);

  const looks = useMemo(() => questLooks(quests), [quests]);
  const cards = useMemo(
    () => questCards(filterQuests(quests, filters), looks, mine),
    [quests, filters, looks, mine]
  );
  return (
    <FlatList
      data={catalogState === 'ready' ? cards : NO_CARDS}
      keyExtractor={(card) => card.quest.id}
      renderItem={({ item, index }) => (
        <QuestPictureCard
          card={item}
          index={index}
          pictureUrl={api.questPictureUrl(item.quest)}
          onSelect={onSelectQuest}
        />
      )}
      accessibilityRole="list"
      showsVerticalScrollIndicator={false}
      // A clipped row would lose the mascot's leaves, which stick out above it.
      removeClippedSubviews={false}
      initialNumToRender={5}
      windowSize={5}
      ItemSeparatorComponent={CardGap}
      style={styles.list}
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <View style={styles.top}>
          <View style={styles.header}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              onPress={onBack}
              hitSlop={slopFor(40)}
              style={[
                styles.backButton,
                { backgroundColor: tokens.background.surface, borderColor: tokens.border.subtle }
              ]}
            >
              <Chevron direction="back" color={tokens.text.primary} />
            </Pressable>
            <Text accessibilityRole="header" style={[styles.title, { color: tokens.text.primary }]}>
              Quests
            </Text>
          </View>
          {quests.length > 0 && <QuestFiltersBar filters={filters} onChange={setFilters} />}
        </View>
      }
      ListEmptyComponent={
        <QuestCatalogNotice
          state={catalogState}
          onRetry={() => void load()}
          onStart={onStart}
          onShowAll={() => setFilters(initialQuestFilters)}
        />
      }
    />
  );
}

const NO_CARDS: readonly QuestCard[] = [];
const CardGap = () => <View style={styles.gap} />;

function QuestFiltersBar({
  filters,
  onChange
}: {
  filters: QuestFilters;
  onChange: (filters: QuestFilters) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.filters}
      style={styles.filtersScroll}
    >
      <FilterTab
        label="All"
        active={!filters.under30 && !filters.stepFree}
        onPress={() => onChange(initialQuestFilters)}
      />
      <FilterTab
        label="Under 30 min"
        active={filters.under30}
        onPress={() => onChange({ ...filters, under30: !filters.under30 })}
      />
      <FilterTab
        label="Step-free"
        active={filters.stepFree}
        onPress={() => onChange({ ...filters, stepFree: !filters.stepFree })}
      />
    </ScrollView>
  );
}

function FilterTab({
  label,
  active,
  onPress
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const { tokens } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.filter,
        { backgroundColor: tokens.background.surfaceInset, borderColor: tokens.border.subtle },
        active && { backgroundColor: tokens.action.primary, borderColor: tokens.action.primary }
      ]}
    >
      <Text
        style={{ color: active ? tokens.text.onAccent : tokens.text.secondary, fontWeight: '700' }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** What the list says when there is no card to show. */
function QuestCatalogNotice({
  state,
  onRetry,
  onStart,
  onShowAll
}: {
  state: QuestCatalogState;
  onRetry: () => void;
  onStart: () => void;
  onShowAll: () => void;
}) {
  // Guidance is resolved before the state branches so the hook order is fixed;
  // an empty catalog is the only case with anything to say.
  const guidanceCandidates = useMemo<readonly LoopGuidanceCue[]>(
    () => (state === 'empty' ? ['quest-empty'] : []),
    [state]
  );
  const guidance = useLoopGuidance(guidanceCandidates);
  if (state === 'loading') return <SheetState title="Loading quests" copy="One moment." />;
  if (state === 'offline')
    return (
      <SheetState
        title="You're offline"
        copy="Quests show once you're back online."
        action="Try again"
        onPress={onRetry}
      />
    );
  if (state === 'configuration')
    return <SheetState title="Explore needs setup" copy="Quests aren't available right now." />;
  if (state === 'error')
    return (
      <SheetState
        title="Quests unavailable"
        copy="Couldn't load quests. You can still start a run."
        action="Try again"
        onPress={onRetry}
      />
    );
  if (state === 'empty')
    return (
      <>
        <SheetState
          title="No quests here yet"
          copy={FAILURE_COPY.noQuests}
          action="Start a run"
          onPress={onStart}
        />
        {guidance.cue && <LoopCallout cue={guidance.cue} onDismiss={guidance.dismiss} />}
      </>
    );
  return (
    <SheetState
      title="No quests match"
      copy="Try another filter."
      action="Show all"
      onPress={onShowAll}
    />
  );
}

function SheetState({
  title,
  copy,
  action,
  onPress
}: {
  title: string;
  copy: string;
  action?: string;
  onPress?: () => void;
}) {
  const { tokens } = useAppTheme();
  return (
    <View style={styles.sheetState} accessibilityLiveRegion="polite">
      <Text style={[styles.noticeTitle, { color: tokens.text.primary }]}>{title}</Text>
      <Text style={[styles.copy, { color: tokens.text.secondary }]}>{copy}</Text>
      {action && onPress && (
        <Pressable
          accessibilityRole="button"
          onPress={onPress}
          style={[styles.actionButton, { backgroundColor: tokens.action.primary }]}
        >
          <Text style={{ color: tokens.text.onAccent, fontWeight: '700' }}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  // The padding is inside the list, so nothing that sticks out of a card is cut.
  list: { flex: 1 },
  content: { flexGrow: 1, padding: space.xl },
  // Room above the first card for its mascot.
  top: { gap: space.md, paddingBottom: space.lg },
  gap: { height: space.lg },
  header: { alignItems: 'center', flexDirection: 'row', gap: space.md },
  backButton: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    height: 40,
    justifyContent: 'center',
    width: 40
  },
  title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.8 },
  copy: { fontSize: 14, lineHeight: 20 },
  // One scrolling row: wrapped chips pushed the list down by a second line.
  filters: {
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingVertical: space.xs
  },
  // Bleeds to the screen edge so the row reads as scrollable, not cut off.
  filtersScroll: { flexGrow: 0, marginHorizontal: -space.xl, marginTop: space.xs },
  filter: {
    borderRadius: radius.sheet,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: space.md
  },
  noticeTitle: { fontSize: 15, fontWeight: '700' },
  sheetState: { gap: space.sm, paddingVertical: space.sm },
  actionButton: {
    alignSelf: 'flex-start',
    borderRadius: radius.sheet,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: space.lg
  }
});
