import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pressable } from '../components/Pressable';
import Svg, { Path } from 'react-native-svg';
import type { InboxEntry, NotificationKind } from '@runsphere/contracts';
import { radius, space, type SemanticTokens } from '@runsphere/ui';
import type { MobileApiClient } from '../api-client';
import { Icon } from '../components/Icon';
import { NavigationIcon } from '../components/NavigationIcon';
import { Skeleton } from '../components/Skeleton';
import { Text } from '../components/Text';
import { BackHeader } from '../components/primitives';
import { useAppStyles } from '../components/styles';
import { TEXT_TAP_SLOP, slopFor } from '../components/touch';
import { themeTokens } from '../theme/colour-themes';
import { useAppTheme } from '../theme/theme';
import {
  NOTIFICATIONS_EMPTY,
  NOTIFICATIONS_EMPTY_TITLE,
  NOTIFICATION_TARGET_LABEL,
  inboxLayout,
  inboxRows,
  inboxState,
  notificationsErrorState,
  notificationsStatusMessage,
  unreadIds,
  type InboxRow,
  type NotificationTarget,
  type NotificationsRemoteState
} from './notifications-model';

/**
 * The notification inbox (milestone 2.9). What gets sent is set on
 * `NotificationSettingsScreen`, one tap away in the header.
 *
 * The inbox is the delivery of record (ADR-0009). A push carries only an id
 * and a deep link, so this is the screen that actually shows what happened,
 * and it works with push switched off or unavailable.
 *
 * Entries are marked read only when the account opens this screen, never by a
 * background refresh: "read" should mean a person saw it. They keep their new
 * look until the screen is opened again, or it would vanish as it loads.
 */
const useInbox = (api: MobileApiClient, onSessionExpired: () => void) => {
  const [entries, setEntries] = useState<readonly InboxEntry[]>([]);
  const [state, setState] = useState<NotificationsRemoteState>('loading');
  const mounted = useRef(true);
  const generation = useRef(0);
  const sessionExpirationHandled = useRef(false);

  const load = useCallback(() => {
    const requestGeneration = ++generation.current;
    setState('loading');
    void api
      .getNotificationInbox()
      .then((next) => {
        if (!mounted.current || requestGeneration !== generation.current) return;
        setEntries(next);
        setState(inboxState(next));
        const unread = unreadIds(next);
        // Best effort: if this fails they stay unread, and the next open tries again.
        if (unread.length) void api.markNotificationsRead(unread).catch(() => undefined);
      })
      .catch((error: unknown) => {
        if (!mounted.current || requestGeneration !== generation.current) return;
        const next = notificationsErrorState(error);
        setState(next);
        if (next === 'session-expired' && !sessionExpirationHandled.current) {
          sessionExpirationHandled.current = true;
          onSessionExpired();
        }
      });
  }, [api, onSessionExpired]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  return { entries, state, reload: load };
};

export function NotificationsScreen({
  api,
  onBack,
  onOpenSettings,
  onOpenTarget,
  onSessionExpired
}: {
  api: MobileApiClient;
  onBack: () => void;
  onOpenSettings: () => void;
  /** Navigates to the only destinations an entry can honestly reach. */
  onOpenTarget: (target: NotificationTarget) => void;
  onSessionExpired: () => void;
}) {
  const shared = useAppStyles();
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const { entries, state, reload } = useInbox(api, onSessionExpired);
  const { hero, sections } = useMemo(() => {
    const now = new Date();
    return inboxLayout(inboxRows(entries, now), now);
  }, [entries]);

  return (
    <>
      <BackHeader
        label="Notifications"
        onBack={onBack}
        prominent
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Alert settings"
            hitSlop={slopFor(40)}
            onPress={onOpenSettings}
            style={({ pressed }) => [shared.headerButton, pressed && shared.buttonPressed]}
          >
            <NavigationIcon name="settings" color={tokens.text.primary} />
          </Pressable>
        }
      />
      <Text accessibilityLiveRegion="polite" style={shared.visuallyHidden}>
        {notificationsStatusMessage(state, '', unreadIds(entries).length)}
      </Text>

      {state === 'loading' && !entries.length && <InboxSkeleton styles={styles} />}

      {state === 'empty' && (
        <View style={[styles.card, styles.message]}>
          <View style={styles.disc}>
            <NavigationIcon name="bell" size={20} color={tokens.text.primary} />
          </View>
          <Text style={styles.messageTitle}>{NOTIFICATIONS_EMPTY_TITLE}</Text>
          <Text style={styles.messageBody}>{NOTIFICATIONS_EMPTY}</Text>
        </View>
      )}

      {(state === 'offline' || state === 'error' || state === 'configuration') && (
        <View style={[styles.card, styles.message]}>
          <Text style={styles.messageTitle}>
            {state === 'offline' ? 'You’re offline' : 'Couldn’t load notifications'}
          </Text>
          <Text style={styles.messageBody}>
            {state === 'offline'
              ? 'Nothing is lost. Check your connection and try again.'
              : 'Nothing is lost. Try again in a moment.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            hitSlop={TEXT_TAP_SLOP}
            onPress={reload}
          >
            <Text style={styles.retry}>Try again</Text>
          </Pressable>
        </View>
      )}

      {hero && <GroundCard row={hero} onOpenTarget={onOpenTarget} />}

      {sections.map((section) => (
        <View key={section.title} style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {section.title}
          </Text>
          <View style={styles.card}>
            {section.rows.map((row, index) => (
              <InboxRowView
                key={row.id}
                row={row}
                last={index === section.rows.length - 1}
                styles={styles}
                tokens={tokens}
                onOpenTarget={onOpenTarget}
              />
            ))}
          </View>
        </View>
      ))}
    </>
  );
}

function KindIcon({ kind, color }: { kind: NotificationKind; color: string }) {
  switch (kind) {
    case 'territory_claim':
      return <Icon name="land-plot" size={20} color={color} />;
    case 'friend_request':
      return <Icon name="user-plus" size={20} color={color} />;
    case 'club_invite':
      return <Icon name="users" size={20} color={color} />;
    case 'account':
      return <Icon name="shield-check" size={20} color={color} />;
    case 'challenge_invite':
    case 'challenge_finished':
      return <NavigationIcon name="swords" size={20} color={color} />;
    case 'competition':
    case 'territory_season':
      return <NavigationIcon name="trophy" size={20} color={color} />;
    case 'quest':
      return <NavigationIcon name="flag" size={20} color={color} />;
    case 'streak':
      return <NavigationIcon name="runner" size={20} color={color} />;
    case 'system':
      return <NavigationIcon name="bell" size={20} color={color} />;
  }
}

function InboxRowView({
  row,
  last,
  styles,
  tokens,
  onOpenTarget
}: {
  row: InboxRow;
  last: boolean;
  styles: InboxStyles;
  tokens: SemanticTokens;
  onOpenTarget: (target: NotificationTarget) => void;
}) {
  const { target } = row;
  const content = (
    <>
      <View style={[styles.disc, row.unread && styles.discNew]}>
        <KindIcon
          kind={row.kind}
          color={row.unread ? tokens.text.onSelected : tokens.text.primary}
        />
      </View>
      <View style={styles.copy}>
        <View style={styles.topline}>
          <Text style={[styles.rowTitle, row.unread && styles.rowTitleNew]}>{row.title}</Text>
          <Text style={[styles.age, row.unread && styles.ageNew]}>{row.shortAge}</Text>
        </View>
        {row.body ? <Text style={styles.body}>{row.body}</Text> : null}
      </View>
    </>
  );
  const rowStyle = [styles.row, !row.body && styles.rowCentred, !last && styles.rowDivider];
  // An entry with nowhere to go is read, not pressed.
  if (!target)
    return (
      <View accessible accessibilityLabel={row.accessibilityLabel} style={rowStyle}>
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.accessibilityLabel}
      accessibilityHint={NOTIFICATION_TARGET_LABEL[target]}
      onPress={() => onOpenTarget(target)}
      style={({ pressed }) => [...rowStyle, pressed && styles.rowPressed]}
    >
      {content}
    </Pressable>
  );
}

/**
 * Somebody ran at your ground since you last looked. Dark in both themes, like
 * the season card on Home, so it reads as Turf news and not another list row.
 */
function GroundCard({
  row,
  onOpenTarget
}: {
  row: InboxRow;
  onOpenTarget: (target: NotificationTarget) => void;
}) {
  const { target } = row;
  const { colourTheme } = useAppTheme();
  const night = themeTokens('dark', colourTheme).solid;
  const heroStyles = useMemo(() => createHeroStyles(night), [night]);
  return (
    <View style={heroStyles.card}>
      <View pointerEvents="none" style={heroStyles.art}>
        <Svg width={190} height={190} viewBox="0 0 190 190" accessible={false}>
          <Path
            d="M95 8 170 50v86l-75 44-75-44V50Z"
            fill="none"
            stroke={night.brand.lime}
            strokeWidth={2}
            opacity={0.25}
          />
          <Path
            d="M95 36 146 65v60l-51 30-51-30V65Z"
            fill="none"
            stroke={night.brand.lime}
            strokeWidth={2}
            opacity={0.45}
          />
          <Path d="M95 64 122 79v32l-27 16-27-16V79Z" fill={night.brand.lime} />
        </Svg>
      </View>
      <View accessible accessibilityLabel={row.accessibilityLabel}>
        <Text style={heroStyles.eyebrow}>
          {['Your ground', row.shortAge].filter(Boolean).join(' · ')}
        </Text>
        <Text style={heroStyles.title}>{row.title}</Text>
        {row.body ? <Text style={heroStyles.body}>{row.body}</Text> : null}
      </View>
      {target && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={NOTIFICATION_TARGET_LABEL[target]}
          onPress={() => onOpenTarget(target)}
          style={({ pressed }) => [heroStyles.action, pressed && heroStyles.actionPressed]}
        >
          <Text style={heroStyles.actionText}>{NOTIFICATION_TARGET_LABEL[target]}</Text>
        </Pressable>
      )}
    </View>
  );
}

function InboxSkeleton({ styles }: { styles: InboxStyles }) {
  return (
    <View style={styles.card}>
      {[0, 1, 2].map((index) => (
        <View key={index} style={[styles.row, index < 2 && styles.rowDivider]}>
          <Skeleton width={40} height={40} round />
          <View style={[styles.copy, styles.skeletonCopy]}>
            <Skeleton width="60%" height={14} />
            <Skeleton height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}

type InboxStyles = ReturnType<typeof createStyles>;

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    section: { marginBottom: space.xl },
    sectionTitle: {
      color: t.text.tertiary,
      fontSize: 13,
      fontWeight: '600',
      lineHeight: 18,
      marginBottom: space.sm
    },
    card: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 1,
      overflow: 'hidden'
    },
    row: { flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 14 },
    rowCentred: { alignItems: 'center' },
    rowDivider: { borderBottomColor: t.border.subtle, borderBottomWidth: 1 },
    rowPressed: { backgroundColor: t.background.surfaceInset },
    disc: {
      alignItems: 'center',
      backgroundColor: t.background.surfaceInset,
      borderRadius: 20,
      height: 40,
      justifyContent: 'center',
      width: 40
    },
    discNew: { backgroundColor: t.action.selected },
    copy: { flex: 1 },
    skeletonCopy: { gap: space.sm, justifyContent: 'center' },
    topline: { alignItems: 'baseline', flexDirection: 'row', gap: space.sm },
    rowTitle: {
      color: t.text.primary,
      flex: 1,
      fontSize: 15,
      fontWeight: '500',
      lineHeight: 20
    },
    rowTitleNew: { fontWeight: '600' },
    age: {
      color: t.text.tertiary,
      flexShrink: 0,
      fontSize: 13,
      fontVariant: ['tabular-nums'],
      lineHeight: 18
    },
    ageNew: { color: t.text.accent, fontWeight: '600' },
    body: { color: t.text.secondary, fontSize: 14, lineHeight: 20, marginTop: space.xxs },
    message: { alignItems: 'flex-start', gap: space.sm, marginBottom: space.xl, padding: space.lg },
    messageTitle: { color: t.text.primary, fontSize: 17, fontWeight: '600', lineHeight: 22 },
    messageBody: { color: t.text.secondary, fontSize: 14, lineHeight: 20 },
    retry: { color: t.text.accent, fontSize: 15, fontWeight: '600', marginTop: space.xs }
  });

const createHeroStyles = (night: SemanticTokens) =>
  StyleSheet.create({
    card: {
      backgroundColor: night.background.surface,
      borderColor: night.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 1,
      marginBottom: space.xl,
      overflow: 'hidden',
      padding: space.xl
    },
    art: { position: 'absolute', right: -34, top: -42 },
    eyebrow: { color: night.text.accent, fontSize: 13, fontWeight: '500', lineHeight: 18 },
    // Kept clear of the drawing on the right.
    title: {
      color: night.text.primary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.4,
      lineHeight: 34,
      marginBottom: space.sm,
      marginTop: 36,
      maxWidth: '68%'
    },
    body: { color: night.text.secondary, fontSize: 15, lineHeight: 22 },
    action: {
      alignItems: 'center',
      backgroundColor: night.action.primary,
      borderRadius: radius.pill,
      justifyContent: 'center',
      marginTop: 18,
      minHeight: 48,
      paddingHorizontal: space.lg
    },
    actionPressed: { backgroundColor: night.action.primaryPressed },
    actionText: { color: night.text.onAccent, fontSize: 15, fontWeight: '600' }
  });
