import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import Animated, {
  Extrapolation,
  FadeInDown,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ActivityMetrics } from '@runsphere/contracts';
import { space } from '@runsphere/ui';
import type { MobileApiClient } from '../api-client';
import { NavigationIcon } from '../components/NavigationIcon';
import { useAppStyles } from '../components/styles';
import { failureMessage } from '../failure-copy';
import { useAppTheme } from '../theme/theme';
import type { RunDetailSlotProps } from './RunDetailHost';
import { BestEfforts, DeleteRunAction, RunSplits, RunStatGrid } from './RunSummary';
import { RunDetailMap } from './RunDetailMap';
import { RunReplayScreen } from './RunReplayScreen';
import { RunChart } from './RunCharts';
import { RunShareAction } from './RunShareSheet';
import { runShareCard } from './run-share-model';
import { SECTION_RISE, SECTION_STAGGER_MS } from './run-detail-model';
import {
  DELETE_FAILED,
  ROUTE_HIDDEN,
  bestEffortRows,
  linesFromGeometry,
  splitRows,
  statCells,
  thinLines,
  type Scrub
} from './run-detail-layout-model';
import { routeThumbnailPath, runCard } from './run-log-model';

/** The route area takes about 55% of the screen, and shrinks to half that as you scroll. */
export const ROUTE_AREA_SHARE = 0.55;

export type RunDetailApi = Pick<MobileApiClient, 'activityStatus' | 'deleteActivity'>;

/**
 * One run, opened from a run log (M9 9.16–9.19). The header is the drag
 * handle: pull it down, or press Back, to close.
 *
 * Your own run loads its metrics and full trimmed route from the server, so it
 * shows splits, charts and best efforts, and can be deleted. Someone else's run
 * shows only what their run log item carries (9.14, 9.20).
 */
export function RunDetailScreen({
  run,
  close,
  dragHandlers,
  progress,
  reduceMotion,
  api,
  onDelete
}: RunDetailSlotProps & { api: RunDetailApi; onDelete?: () => Promise<void> }) {
  const styles = useAppStyles();
  const { tokens, colorScheme } = useAppTheme();
  const { width, height } = useWindowDimensions();
  // The overlay is absolutely placed, so it ignores the shell's safe area: the
  // header clears the status bar itself (found on a phone).
  const insets = useSafeAreaInsets();
  const card = runCard(run.item);
  const areaHeight = Math.round(height * ROUTE_AREA_SHARE);
  const contentWidth = Math.max(1, width - 2 * space.lg);
  const chartWidth = Math.max(1, contentWidth - 2 * (space.md + 1));
  const [metrics, setMetrics] = useState<ActivityMetrics>();
  const [fullLines, setFullLines] = useState<[number, number][][]>();
  const [loading, setLoading] = useState(run.owner);
  const [scrub, setScrub] = useState<Scrub>();
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const [replayOpen, setReplayOpen] = useState(false);

  useEffect(() => {
    if (!run.owner) return;
    let active = true;
    void api
      .activityStatus(run.item.id)
      .then((detail) => {
        if (!active) return;
        if (detail.metrics) setMetrics(detail.metrics);
        const lines = linesFromGeometry(detail.geometry);
        if (lines?.length) setFullLines(thinLines(lines));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, run.owner, run.item.id]);

  const lines = useMemo(() => fullLines ?? run.item.route ?? [], [fullLines, run.item.route]);
  const line = routeThumbnailPath(run.item.route, 100, 12);
  // Your own runs only, from the server's numbers when they are in and the log's
  // otherwise. The route is the one the server returns, already trimmed.
  const shareCard = useMemo(
    () =>
      run.owner
        ? runShareCard({
            metrics: metrics ?? {
              distanceMeters: run.item.distanceMeters,
              elapsedSeconds: run.item.durationSeconds,
              movingPaceSecondsPerKm: run.item.paceSecondsPerKm,
              elevation:
                run.item.elevationGainMeters === null
                  ? null
                  : { gainMeters: run.item.elevationGainMeters }
            },
            startedAt: run.item.startedAt,
            startedOn: run.item.startedOn,
            lines
          })
        : null,
    [run.owner, run.item, metrics, lines]
  );
  const scroll = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scroll.value = event.contentOffset.y;
  });
  const area = useAnimatedStyle(() => ({
    height: interpolate(
      scroll.value,
      [0, areaHeight / 2],
      [areaHeight, areaHeight / 2],
      Extrapolation.CLAMP
    )
  }));
  const thumbnailFade = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  const mapFade = useAnimatedStyle(() => ({ opacity: progress.value }));

  const remove = async () => {
    setDeleting(true);
    setNotice('');
    try {
      if (onDelete) await onDelete();
      else await api.deleteActivity(run.item.id);
      run.onDeleted?.();
      close();
    } catch (error) {
      setNotice(failureMessage(error, DELETE_FAILED));
      setDeleting(false);
    }
  };

  let order = 0;
  const section = (children: ReactNode) => {
    const index = order++;
    return (
      <Animated.View
        key={index}
        {...(reduceMotion
          ? {}
          : {
              entering: FadeInDown.delay(index * SECTION_STAGGER_MS)
                .duration(260)
                .withInitialValues({ opacity: 0, transform: [{ translateY: SECTION_RISE }] })
            })}
      >
        {children}
      </Animated.View>
    );
  };

  const splits = splitRows(metrics);
  const efforts = bestEffortRows(metrics);

  return (
    <View style={styles.flexCopy}>
      <View {...dragHandlers} style={[styles.runDetailHeader, { paddingTop: insets.top + 8 }]}>
        <View style={styles.runDetailGrabber} />
        <View style={styles.runDetailHeading}>
          <View style={styles.flexCopy}>
            <Text style={styles.eyebrow}>{card.badge ?? 'RUN'}</Text>
            <Text accessibilityRole="header" style={styles.recordTitle}>
              {card.when}
            </Text>
            {card.source ? <Text style={styles.muted}>{card.source}</Text> : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close run"
            onPress={close}
            style={({ pressed }) => [styles.runDetailClose, pressed && styles.buttonPressed]}
          >
            <NavigationIcon name="close" color={tokens.text.primary} />
          </Pressable>
        </View>
      </View>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.runDetailBody, { paddingBottom: insets.bottom + space.xl }]}
      >
        {lines.length ? (
          <Animated.View style={[styles.runDetailRouteArea, area]}>
            <Animated.View style={[styles.runDetailMapLayer, mapFade]}>
              <RunDetailMap
                lines={lines}
                paceSeries={metrics?.paceSeries}
                reduceMotion={reduceMotion}
                scheme={colorScheme}
                marker={scrub?.position}
                accessibilityLabel={run.owner ? 'Your route' : 'Their route'}
              />
            </Animated.View>
            {line ? (
              <Animated.View
                pointerEvents="none"
                style={[styles.runDetailThumbnail, thumbnailFade]}
              >
                <Svg
                  width={Math.min(contentWidth, areaHeight)}
                  height={Math.min(contentWidth, areaHeight)}
                  viewBox="0 0 100 100"
                  accessible={false}
                >
                  <Path
                    d={line.path}
                    stroke={tokens.action.primary}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                  <Circle
                    cx={line.start[0]}
                    cy={line.start[1]}
                    r={2.5}
                    fill={tokens.status.success}
                  />
                  <Circle
                    cx={line.finish[0]}
                    cy={line.finish[1]}
                    r={2.5}
                    fill={tokens.text.primary}
                  />
                </Svg>
              </Animated.View>
            ) : null}
          </Animated.View>
        ) : !run.owner ? (
          <Text style={styles.rowDetail}>{ROUTE_HIDDEN}</Text>
        ) : null}

        {card.result
          ? section(
              <View style={styles.runResultCard}>
                <Text style={styles.eyebrow}>{card.badge ?? 'RUN'}</Text>
                <Text style={styles.rowTitle}>{card.result}</Text>
              </View>
            )
          : null}

        {section(<RunStatGrid cells={statCells(run.item, metrics)} />)}

        {loading ? <Text style={styles.muted}>Loading your splits…</Text> : null}

        {splits.length ? section(<RunSplits rows={splits} />) : null}

        {metrics && metrics.paceSeries.length > 1
          ? section(
              <RunChart
                kind="pace"
                metrics={metrics}
                lines={lines}
                width={chartWidth}
                onScrub={setScrub}
              />
            )
          : null}
        {metrics && metrics.elevationSeries.length > 1
          ? section(
              <RunChart
                kind="elevation"
                metrics={metrics}
                lines={lines}
                width={chartWidth}
                onScrub={setScrub}
              />
            )
          : null}

        {efforts.length ? section(<BestEfforts rows={efforts} />) : null}

        {shareCard
          ? section(
              <View style={styles.runDetailActions}>
                {lines.some((part) => part.length > 1) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Replay your run on the map"
                    onPress={() => setReplayOpen(true)}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      styles.runDetailReplay,
                      pressed && styles.buttonPressed
                    ]}
                  >
                    <Text style={styles.secondaryText}>Replay your run</Text>
                  </Pressable>
                ) : null}
                <RunShareAction card={shareCard} />
              </View>
            )
          : null}

        {run.owner
          ? section(
              <DeleteRunAction busy={deleting} error={notice} onDelete={() => void remove()} />
            )
          : null}
      </Animated.ScrollView>
      {replayOpen && shareCard ? (
        // Over the whole detail page: a replay is its own full-screen view.
        <View style={StyleSheet.absoluteFill}>
          <RunReplayScreen
            lines={lines}
            distanceMeters={metrics?.distanceMeters ?? run.item.distanceMeters}
            averagePace={metrics?.movingPaceSecondsPerKm ?? run.item.paceSecondsPerKm}
            elapsedSeconds={metrics?.elapsedSeconds ?? run.item.durationSeconds}
            onClose={() => setReplayOpen(false)}
          />
        </View>
      ) : null}
    </View>
  );
}
