import { useMemo } from 'react';
import { PanResponder, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { Pressable } from '../components/Pressable';
import { motion, radius, space, typeScale } from '@runsphere/ui';
import type { RecordingState } from '../activity-recorder-core';
import { FloatingSurface } from '../components/FloatingSurface';
import { GlowBackdrop } from '../components/GlowBackdrop';
import { HeroFill } from '../components/HeroFill';
import type { SafetyShareStatus } from '../safety-share-sender-model';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton';
import { NavigationIcon } from '../components/NavigationIcon';
import { useAppStyles } from '../components/styles';
import { Text } from '../components/Text';
import { SurfaceScope, useAppTheme } from '../theme/theme';
import type { GhostCard } from './ghost-race-model';
import {
  formatLastClear,
  formatProvisionalDuration,
  GPS_LABEL,
  panelOpenAfterSwipe,
  type LiveGpsStatus
} from './live-activity-model';
import { questStopsLine, type QuestStopRow } from './quest-stops-model';
import { ROUTE_GUIDE_CAPTION } from './route-preview-model';

/**
 * The live run's HUD: two chips over the map and one panel under it. It only
 * draws what it is given; recording, GPS and recovery stay in
 * `ActivityRecording`.
 *
 * Colours come from the shared stylesheet's roles, so both themes are covered
 * by the pairs its contrast tests already check.
 */

/** Closer than this, closing the loop is worth the panel's one line. */
export const NEAR_START_METRES = 500;

export interface LiveRunContextInput {
  /** Present on a Quest run only. */
  readonly quest?:
    | { readonly stops: readonly QuestStopRow[]; readonly secondsLeft: number | undefined }
    | undefined;
  readonly paused: boolean;
  readonly recoveredPause: boolean;
  /** The phone's own loop hint. It never means ground was claimed. */
  readonly loop?: { readonly ready: boolean; readonly gap: number } | undefined;
  /** A GPS warning is on screen, so only a quest keeps its line beside it. */
  readonly gpsWarning: boolean;
  readonly closed?: boolean;
  readonly freePan: boolean;
  readonly guideName?: string | undefined;
}

export interface LiveRunContext {
  readonly text: string;
  /** Ticks every second, so it is drawn apart from the announced text. */
  readonly detail?: string;
  readonly accessibilityLabel?: string;
  readonly success?: boolean;
}

const timeLeft = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')} left`;

/** The one line that matters right now. One cue at a time (`docs/voice.md`). */
export const liveRunContext = ({
  quest,
  paused,
  recoveredPause,
  loop,
  closed,
  gpsWarning,
  freePan,
  guideName
}: LiveRunContextInput): LiveRunContext | undefined => {
  if (quest) {
    const { stops, secondsLeft } = quest;
    const allPassed = stops.length > 0 && stops.every((stop) => stop.passed);
    const timed = secondsLeft !== undefined && !allPassed;
    const text =
      timed && secondsLeft <= 0
        ? "Time's up for this quest. Your run still saves."
        : questStopsLine(stops);
    return {
      text,
      ...(timed && secondsLeft > 0 ? { detail: timeLeft(secondsLeft) } : {}),
      // The map's pins show which stops are left; this says it out loud.
      accessibilityLabel: [
        text,
        ...stops.map((stop) => `${stop.title}, ${stop.passed ? 'passed' : 'not passed yet'}`)
      ].join('. '),
      success: allPassed
    };
  }
  if (paused)
    return {
      text: recoveredPause
        ? "Your run is still paused. Resume when you're ready."
        : "Run paused. Resume when you're ready."
    };
  if (gpsWarning) return undefined;
  if (closed || loop?.ready) return { text: 'Loop closed. Keep going if you like.', success: true };
  if (loop && loop.gap <= NEAR_START_METRES) {
    // Rounded so it reads at a glance and isn't announced on every point.
    // Not "from your start": a pause or GPS gap begins a new loop elsewhere.
    const step = loop.gap < 100 ? 10 : 50;
    return { text: `Close the loop · ${Math.max(10, Math.round(loop.gap / step) * step)} m` };
  }
  if (freePan) return { text: 'Tap the locate button to follow you again.' };
  if (guideName) return { text: `${guideName} · ${ROUTE_GUIDE_CAPTION}` };
  return undefined;
};

/** Minutes and seconds until the first hour, so the digits can stay large. */
const runClock = (seconds: number): string =>
  formatProvisionalDuration(seconds).replace(/^00:/, '');

export function LiveRunChips({ state, gps }: { state: RecordingState; gps: LiveGpsStatus }) {
  const styles = useAppStyles();
  const { tokens } = useAppTheme();
  const paused = state === 'paused';
  const chip = {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space.sm,
    minHeight: 40,
    paddingHorizontal: space.lg
  } as const;
  const label = { color: tokens.text.primary, fontSize: typeScale.body.size, maxWidth: 160 };
  return (
    <View
      pointerEvents="none"
      style={{
        flexDirection: 'row',
        gap: space.sm,
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        left: 12,
        right: 12,
        position: 'absolute',
        top: 12
      }}
    >
      <FloatingSurface
        accessible
        accessibilityLiveRegion="polite"
        corner={radius.pill}
        style={chip}
      >
        <View
          style={[
            styles.liveGpsDot,
            { backgroundColor: paused ? tokens.status.warning : tokens.status.error }
          ]}
        />
        <Text maxFontSizeMultiplier={1.3} style={[styles.liveGpsText, label]}>
          {paused ? 'Paused' : state === 'finishing' ? 'Finishing' : 'Recording'}
        </Text>
      </FloatingSurface>
      {/* Paused, the GPS state is "Paused" too, and one chip says it. */}
      {gps.state !== 'paused' ? (
        <FloatingSurface
          accessible
          accessibilityLabel={`${GPS_LABEL[gps.state]}. ${gps.message}`}
          corner={radius.pill}
          style={chip}
        >
          <SignalBars strong={gps.state === 'strong'} />
          <Text maxFontSizeMultiplier={1.3} style={[styles.liveGpsText, label]}>
            {GPS_LABEL[gps.state]}
          </Text>
        </FloatingSurface>
      ) : null}
    </View>
  );
}

/** Four rising bars, or one when the signal is poor. The words beside it say the same. */
function SignalBars({ strong }: { strong: boolean }) {
  const { tokens } = useAppTheme();
  return (
    <View style={{ alignItems: 'flex-end', flexDirection: 'row', gap: space.xxs }}>
      {[6, 9, 12, 15].map((height, bar) => (
        <View
          key={height}
          style={{
            backgroundColor: strong
              ? tokens.status.success
              : bar === 0
                ? tokens.status.warning
                : tokens.border.strong,
            borderRadius: 1,
            height,
            width: 4
          }}
        />
      ))}
    </View>
  );
}

function Metric({
  label,
  value,
  unit,
  role
}: {
  label: string;
  value: string;
  /** Said beside the number, which then needs no label under it. */
  unit?: string;
  role: 'liveMetric' | 'display' | 'title';
}) {
  const styles = useAppStyles();
  return (
    <View accessible accessibilityLabel={`${label}, ${value}`} style={styles.metricCell}>
      {/* Shrinks to fit rather than wrapping: a long run on a narrow phone. */}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        maxFontSizeMultiplier={1.15}
        style={[
          styles.metricCellValue,
          { fontSize: typeScale[role].size, lineHeight: typeScale[role].lineHeight }
        ]}
      >
        {value}
        {unit ? <Text style={{ fontSize: typeScale.title.size }}>{` ${unit}`}</Text> : null}
      </Text>
      {unit ? null : (
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={[styles.metricCellLabel, { fontSize: typeScale.body.size, fontWeight: '500' }]}
        >
          {label}
        </Text>
      )}
    </View>
  );
}

export interface LiveRunPanelProps {
  readonly state: RecordingState;
  readonly gps: LiveGpsStatus;
  readonly safety?: SafetyShareStatus | undefined;
  readonly now: number;
  readonly distanceMeters: number;
  readonly clockSeconds: number;
  readonly pace: string;
  readonly context: LiveRunContext | undefined;
  readonly ghost: GhostCard | undefined;
  /** What went wrong, if anything. Shown in both sizes, never hidden. */
  readonly problems: readonly string[];
  readonly largeStats: boolean;
  readonly onLargeStats: (update: (large: boolean) => boolean) => void;
  /** Pause, resume or finish is being saved; no second one can start. */
  readonly busy: boolean;
  readonly locked: boolean;
  readonly onLock: () => void;
  readonly onUnlock: () => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onFinish: () => void;
}

/** Glass over the map, with its own glow (ADR-0026). The map stays solid. */
export function LiveRunPanel(props: LiveRunPanelProps) {
  return (
    <SurfaceScope glass>
      <LiveRunPanelBody {...props} />
    </SurfaceScope>
  );
}

function LiveRunPanelBody({
  state,
  gps,
  safety,
  now,
  distanceMeters,
  clockSeconds,
  pace,
  context,
  ghost,
  problems,
  largeStats,
  onLargeStats,
  busy,
  locked,
  onLock,
  onUnlock,
  onPause,
  onResume,
  onFinish
}: LiveRunPanelProps) {
  const styles = useAppStyles();
  const { tokens, reduceMotion } = useAppTheme();
  // The panel grows into its new size (owner's call, 2026-12-17: the snap read
  // as broken). Short, and skipped under Reduce Motion.
  const panelLayout = reduceMotion ? {} : { layout: LinearTransition.duration(motion.base) };
  const statsEnter = reduceMotion ? {} : { entering: FadeIn.duration(motion.base) };
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_event, gesture) =>
          onLargeStats((large) => panelOpenAfterSwipe(large, gesture.dy))
      }),
    [onLargeStats]
  );
  const toggle = () => onLargeStats((large) => !large);
  const toggleLabel = largeStats ? 'Show smaller stats' : 'Show larger stats';
  // A run interrupted while ending comes back as 'finishing': it can only be
  // finished, so it must get Finish without a pause it can no longer make.
  const stopped = state === 'paused' || state === 'finishing';
  const ink = styles.appearanceSelectedLabel.color;
  const primary = {
    alignItems: 'center',
    borderRadius: radius.pill,
    flex: 1,
    flexDirection: 'row',
    gap: space.sm,
    justifyContent: 'center',
    overflow: 'hidden'
  } as const;
  const primaryLabel = { fontSize: typeScale.subheading.size, fontWeight: '700' } as const;
  const controlHeight = stopped ? 56 : 64;
  const distance = (distanceMeters / 1_000).toFixed(2);
  const gpsWarning = gps.state !== 'strong' && gps.state !== 'paused';
  const lastQueued =
    safety?.lastQueuedAtMs === undefined ? undefined : new Date(safety.lastQueuedAtMs);
  const queuedTime = lastQueued
    ? ` · Last upload ${String(lastQueued.getHours()).padStart(2, '0')}:${String(lastQueued.getMinutes()).padStart(2, '0')}`
    : '';

  return (
    <Animated.View {...panelLayout} style={styles.liveOverlay}>
      <GlowBackdrop />
      {/* Swipe anywhere above the buttons, or tap the handle. */}
      <View {...(locked ? {} : drag.panHandlers)} style={{ gap: space.sm }}>
        {locked ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toggleLabel}
            accessibilityState={{ expanded: largeStats }}
            hitSlop={12}
            onPress={toggle}
            style={styles.liveHandleArea}
          >
            <View style={styles.liveHandle} />
          </Pressable>
        )}

        {gpsWarning ? (
          <View>
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.noticeTitle, { color: tokens.status.warning }]}
            >
              {gps.message}
            </Text>
            {gps.state === 'weak' || gps.state === 'gap' ? (
              <Text style={styles.noticeCopy}>
                {`${formatLastClear(gps.lastUsableAt, now)}. Head for open sky and keep TURFR open.`}
              </Text>
            ) : null}
          </View>
        ) : null}

        {safety ? (
          <View>
            <Text
              accessibilityLiveRegion="polite"
              style={[
                styles.noticeTitle,
                safety.warning && !stopped ? { color: tokens.status.warning } : null
              ]}
            >
              {`${stopped && !safety.ended ? 'Safety sharing paused' : safety.label}${queuedTime}`}
            </Text>
            {safety.ended ? null : (
              <Text style={styles.noticeCopy}>500 m areas · At least 15 min behind</Text>
            )}
          </View>
        ) : null}

        {context ? (
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space.sm }}>
            {context.success ? null : <NavigationIcon name="pin" color={tokens.text.accent} />}
            <Text
              accessibilityLiveRegion="polite"
              {...(context.accessibilityLabel
                ? { accessibilityLabel: context.accessibilityLabel }
                : {})}
              numberOfLines={2}
              style={[
                styles.noticeTitle,
                { flex: 1 },
                context.success ? { color: tokens.status.success } : null
              ]}
            >
              {context.text}
            </Text>
            {context.detail ? <Text style={styles.noticeTitle}>{context.detail}</Text> : null}
          </View>
        ) : null}

        {ghost ? (
          // Announced politely: a screen reader interrupting a run to say
          // somebody is four seconds ahead is worse than saying nothing.
          <View
            accessible
            accessibilityLiveRegion="polite"
            accessibilityLabel={ghost.accessibilityLabel}
            style={[styles.ghostCard, { borderColor: tokens.status[ghost.tone] }]}
          >
            <Text style={[styles.ghostHeadline, { color: tokens.status[ghost.tone] }]}>
              {ghost.headline}
            </Text>
            <Text style={styles.ghostDetail}>{ghost.detail}</Text>
          </View>
        ) : null}

        {largeStats ? (
          <Animated.View key="large" {...statsEnter} style={{ gap: space.sm }}>
            <View style={{ flexDirection: 'row' }}>
              <Metric label="Distance (km)" value={distance} unit="km" role="liveMetric" />
            </View>
            <View
              style={{
                borderTopColor: tokens.border.subtle,
                borderTopWidth: 1,
                flexDirection: 'row',
                paddingTop: space.sm
              }}
            >
              <Metric label="Time" value={runClock(clockSeconds)} role="display" />
              <View style={{ backgroundColor: tokens.border.subtle, width: 1 }} />
              <Metric label="Avg /km" value={pace} role="display" />
            </View>
          </Animated.View>
        ) : (
          <Animated.View key="small" {...statsEnter} style={{ flexDirection: 'row' }}>
            <Metric label="Distance (km)" value={distance} role="title" />
            <Metric label="Time" value={runClock(clockSeconds)} role="title" />
            <Metric label="Avg /km" value={pace} role="title" />
          </Animated.View>
        )}

        {/* Not a live region: a reading a second would talk over everything else. */}
      </View>

      {problems.map((problem) => (
        <View key={problem} accessibilityLiveRegion="polite" style={styles.liveStatus}>
          <Text style={styles.noticeCopy}>{problem}</Text>
        </View>
      ))}

      {locked ? (
        // A fill grows across it while held, as on Finish: a plain long press
        // gave no sign that holding was doing anything.
        <HoldToConfirmButton
          label="Hold to unlock"
          hint="Keep holding to unlock"
          tone="neutral"
          holdMs={650}
          minHeight={controlHeight}
          onConfirm={onUnlock}
        />
      ) : (
        <View
          style={{
            alignItems: 'flex-start',
            flexDirection: 'row',
            gap: space.sm,
            marginTop: space.xs
          }}
        >
          {!stopped ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pause run"
              accessibilityState={{ busy, disabled: busy }}
              disabled={busy}
              onPress={onPause}
              style={({ pressed }) => [
                styles.appearanceSelected,
                primary,
                { minHeight: controlHeight },
                (pressed || busy) && styles.buttonPressed
              ]}
            >
              <HeroFill />
              <View style={{ flexDirection: 'row', gap: 5 }}>
                <View style={{ backgroundColor: ink, borderRadius: 1, height: 18, width: 5 }} />
                <View style={{ backgroundColor: ink, borderRadius: 1, height: 18, width: 5 }} />
              </View>
              <Text
                maxFontSizeMultiplier={1.3}
                style={[styles.appearanceSelectedLabel, primaryLabel]}
              >
                Pause
              </Text>
            </Pressable>
          ) : null}
          {state === 'paused' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Resume run"
              accessibilityState={{ busy, disabled: busy }}
              disabled={busy}
              onPress={onResume}
              style={({ pressed }) => [
                styles.appearanceSelected,
                primary,
                { minHeight: controlHeight },
                (pressed || busy) && styles.buttonPressed
              ]}
            >
              <HeroFill />
              <NavigationIcon name="run" color={ink} size={20} />
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
                style={[styles.appearanceSelectedLabel, primaryLabel]}
              >
                Resume
              </Text>
            </Pressable>
          ) : null}
          {stopped ? (
            // Finishing needs a hold, so a second tap where Pause was can't end
            // the run. The offset cancels the shared button's own top margin.
            <View
              pointerEvents={busy ? 'none' : 'auto'}
              style={{ flex: 1, marginTop: -10, opacity: busy ? 0.6 : 1 }}
            >
              <HoldToConfirmButton label="Finish" hint="Hold to finish" onConfirm={onFinish} />
            </View>
          ) : null}
          {stopped ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Lock run controls"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={onLock}
              style={({ pressed }) => [
                {
                  alignItems: 'center',
                  borderColor: tokens.border.strong,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  height: controlHeight,
                  justifyContent: 'center',
                  width: controlHeight
                },
                pressed && styles.buttonPressed
              ]}
            >
              <NavigationIcon name="lock" color={tokens.text.primary} />
            </Pressable>
          )}
        </View>
      )}
    </Animated.View>
  );
}
