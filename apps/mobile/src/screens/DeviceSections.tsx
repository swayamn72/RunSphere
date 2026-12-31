import { useState, type ReactNode } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle
} from 'react-native';
import { radius, space, typeScale } from '@runsphere/ui';
import { GlassCard } from '../components/GlassCard';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/lucide-icons';
import { Pressable } from '../components/Pressable';
import { PrimaryButton } from '../components/primitives';
import { Text } from '../components/Text';
import { useAppTheme } from '../theme/theme';
import { useGlass } from '../theme/use-glass';
import {
  ADD_DEVICE_TITLE,
  CANCEL_LABEL,
  DELETE_RUNS_LABEL,
  DELETING_RUNS_LABEL,
  DISCONNECT_DELETE_HINT,
  DISCONNECT_LABEL,
  KEEP_RUNS_LABEL,
  connectedTitle,
  disconnectQuestion
} from './watches-model';

export interface DeviceAction {
  readonly label: string;
  /** Said to a screen reader when the label is short or changes while it works. */
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
}

export interface DeviceDisconnect {
  /** The keep-or-delete choice is showing. */
  readonly choosing: boolean;
  readonly deleting: boolean;
  readonly onAsk: () => void;
  readonly onCancel: () => void;
  readonly onKeep: () => void;
  readonly onDelete: () => void;
}

/** One place runs come from: the phone's own store, or a watch brand's account. */
export interface Device {
  readonly id: string;
  readonly name: string;
  readonly icon: IconName;
  /** The maker's own logo, where its rules allow it here. Shown on white, as they ask. */
  readonly logo?: ImageSourcePropType;
  /** `lost`: still connected here, but the brand stopped letting TURFR in. */
  readonly state: 'add' | 'connected' | 'lost';
  readonly detail?: string | undefined;
  /** What just happened, or what is in the way. */
  readonly notes?: readonly string[];
  readonly busy?: boolean;
  /** Tapping a device that isn't connected. Left out when this phone can't have it. */
  readonly add?: (DeviceAction & { readonly icon?: IconName }) | undefined;
  /** The full-width button of a connected device. */
  readonly action?: DeviceAction | undefined;
  /** Shown with Disconnect, a tap into a connected device. */
  readonly about?: string | undefined;
  readonly disconnect?: DeviceDisconnect | undefined;
}

/**
 * "Devices & connections" as the owner picked it (2027-01-01): what is
 * connected first, then one list of what can be added. The phone's store and
 * every watch brand share it, so they read, connect and disconnect the same
 * way (ADR-0020 decision 7).
 */
export function DeviceSections({ devices }: { devices: readonly Device[] }) {
  const mine = devices.filter((device) => device.state !== 'add');
  const others = devices.filter((device) => device.state === 'add');
  return (
    <>
      {mine.length > 0 ? (
        <Section title={connectedTitle(mine.some((device) => device.state === 'lost'))}>
          {mine.map((device) => (
            <ConnectedCard key={device.id} device={device} />
          ))}
        </Section>
      ) : null}
      {others.length > 0 ? (
        <Section title={ADD_DEVICE_TITLE}>
          <GlassCard style={styles.card}>
            {others.map((device, index) => (
              <View key={device.id}>
                {index > 0 ? <Divider /> : null}
                <AddRow device={device} />
              </View>
            ))}
          </GlassCard>
        </Section>
      ) : null}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { tokens } = useAppTheme();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.title, { color: tokens.text.secondary }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function AddRow({ device }: { device: Device }) {
  const { tokens } = useAppTheme();
  const { card } = useGlass();
  const { add, busy = false, detail, name } = device;
  const row = (
    <>
      <Who device={device} />
      {add ? (
        <View style={[styles.plus, { backgroundColor: card.selected }]}>
          <Icon name={add.icon ?? 'plus'} size={20} color={tokens.text.accent} />
        </View>
      ) : null}
    </>
  );
  return (
    <>
      {add ? (
        <Tap
          label={add.accessibilityLabel ?? `${add.label} ${name}`}
          value={detail}
          disabled={busy}
          onPress={add.onPress}
        >
          {row}
        </Tap>
      ) : (
        <View style={styles.row}>{row}</View>
      )}
      <Notes notes={device.notes} />
    </>
  );
}

function ConnectedCard({ device }: { device: Device }) {
  const { tokens } = useAppTheme();
  /** Tapped open: Disconnect is one step in, so the card stays short. */
  const [open, setOpen] = useState(false);
  const { about, action, busy = false, detail, disconnect, name, state } = device;
  const lost = state === 'lost';
  return (
    <GlassCard style={[styles.card, styles.connected]}>
      <Tap
        label={lost ? name : `${name}, connected`}
        value={detail}
        expanded={open}
        onPress={() => {
          if (disconnect?.choosing) disconnect.onCancel();
          setOpen(!open);
        }}
      >
        <Who device={device} />
        <Icon
          name={lost ? 'info' : 'check'}
          size={24}
          color={lost ? tokens.status.warning : tokens.status.success}
        />
        <View style={open ? styles.up : undefined}>
          <Icon name="chevron-down" size={20} color={tokens.text.secondary} />
        </View>
      </Tap>
      {disconnect?.choosing ? null : <Notes notes={device.notes} />}
      {action && !disconnect?.choosing ? (
        <>
          <Divider />
          <View style={styles.block}>
            <TintedButton action={action} disabled={busy} />
          </View>
        </>
      ) : null}
      {open && disconnect ? (
        <>
          {action && !disconnect.choosing ? null : <Divider />}
          <View style={[styles.block, action && !disconnect.choosing && styles.blockAfter]}>
            {disconnect.choosing ? (
              <Choice name={name} busy={busy} disconnect={disconnect} />
            ) : (
              <>
                {about ? <Small>{about}</Small> : null}
                <Stacked>
                  <PrimaryButton
                    label={DISCONNECT_LABEL}
                    accessibilityLabel={`${DISCONNECT_LABEL} ${name}`}
                    compact
                    outlined
                    disabled={busy}
                    onPress={disconnect.onAsk}
                  />
                </Stacked>
              </>
            )}
          </View>
        </>
      ) : null}
    </GlassCard>
  );
}

/** Keep or delete the runs it added, asked every time (ADR-0020 decision 7). */
function Choice({
  name,
  busy,
  disconnect
}: {
  name: string;
  busy: boolean;
  disconnect: DeviceDisconnect;
}) {
  const { tokens } = useAppTheme();
  return (
    <>
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.question, { color: tokens.text.primary }]}
      >
        {disconnectQuestion(name)}
      </Text>
      <Small>{DISCONNECT_DELETE_HINT}</Small>
      <PrimaryButton label={KEEP_RUNS_LABEL} compact disabled={busy} onPress={disconnect.onKeep} />
      <PrimaryButton
        label={disconnect.deleting ? DELETING_RUNS_LABEL : DELETE_RUNS_LABEL}
        accessibilityLabel={DELETE_RUNS_LABEL}
        compact
        outlined
        destructive
        disabled={busy}
        onPress={disconnect.onDelete}
      />
      <PrimaryButton
        label={CANCEL_LABEL}
        compact
        outlined
        disabled={busy}
        onPress={disconnect.onCancel}
      />
    </>
  );
}

/** The device's picture, its name and a line under it. */
function Who({ device }: { device: Device }) {
  const { tokens } = useAppTheme();
  const { card } = useGlass();
  return (
    <>
      {device.logo ? (
        <View style={[styles.tile, { backgroundColor: tokens.text.onDanger }]}>
          <Image source={device.logo} style={styles.logo} accessible={false} />
        </View>
      ) : (
        <View style={[styles.tile, { backgroundColor: card.selected }]}>
          <Icon name={device.icon} size={24} color={tokens.text.primary} />
        </View>
      )}
      <View style={styles.copy}>
        <Text style={[styles.name, { color: tokens.text.primary }]}>{device.name}</Text>
        {device.detail ? <Small>{device.detail}</Small> : null}
      </View>
    </>
  );
}

function Tap({
  label,
  value,
  expanded,
  disabled = false,
  onPress,
  children
}: {
  label: string;
  value?: string | undefined;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { tokens } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }}
      {...(value ? { accessibilityValue: { text: value } } : {})}
      android_ripple={{ color: tokens.scrim.subtle }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }): StyleProp<ViewStyle> => [styles.row, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

/** The accent as a tint, so it stands out without shouting over the list. */
function TintedButton({ action, disabled }: { action: DeviceAction; disabled: boolean }) {
  const { tokens } = useAppTheme();
  const { card } = useGlass();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.accessibilityLabel ?? action.label}
      accessibilityState={{ disabled }}
      android_ripple={{ color: tokens.scrim.subtle }}
      disabled={disabled}
      onPress={action.onPress}
      style={({ pressed }): StyleProp<ViewStyle> => [
        styles.button,
        { borderColor: card.border },
        (pressed || disabled) && styles.pressed
      ]}
    >
      <View style={[styles.tint, { backgroundColor: tokens.text.accent }]} />
      <Text style={[styles.buttonText, { color: tokens.text.primary }]}>{action.label}</Text>
    </Pressable>
  );
}

function Notes({ notes = [] }: { notes?: readonly string[] | undefined }) {
  if (notes.length === 0) return null;
  return (
    <View style={styles.notes}>
      {notes.map((note) => (
        <Small key={note} live>
          {note}
        </Small>
      ))}
    </View>
  );
}

function Small({ children, live = false }: { children: string; live?: boolean }) {
  const { tokens } = useAppTheme();
  return (
    <Text
      accessibilityLiveRegion={live ? 'polite' : 'none'}
      style={[styles.small, { color: tokens.text.secondary }]}
    >
      {children}
    </Text>
  );
}

function Divider() {
  const { card } = useGlass();
  return <View style={[styles.divider, { backgroundColor: card.divider }]} />;
}

/** `PrimaryButton` brings its own space above, for buttons stacked in a column. */
function Stacked({ children }: { children: ReactNode }) {
  return <View style={styles.stacked}>{children}</View>;
}

const TILE = 40;
const styles = StyleSheet.create({
  section: { marginBottom: space.lg },
  title: {
    fontSize: typeScale.bodyStrong.size,
    fontWeight: '600',
    lineHeight: typeScale.bodyStrong.lineHeight,
    marginBottom: space.sm,
    paddingHorizontal: space.xs
  },
  card: { overflow: 'hidden' },
  connected: { marginBottom: space.sm },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: space.lg,
    paddingVertical: space.md
  },
  pressed: { opacity: 0.6 },
  tile: {
    alignItems: 'center',
    borderRadius: radius.control,
    height: TILE,
    justifyContent: 'center',
    width: TILE
  },
  logo: { height: 32, width: 32 },
  copy: { flex: 1, gap: space.xxs },
  name: {
    fontSize: typeScale.subheading.size,
    fontWeight: '600',
    lineHeight: typeScale.subheading.lineHeight
  },
  small: {
    fontSize: typeScale.bodySmall.size,
    lineHeight: typeScale.bodySmall.lineHeight
  },
  plus: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 36,
    justifyContent: 'center',
    width: 36
  },
  up: { transform: [{ rotate: '180deg' }] },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: space.lg },
  notes: { gap: space.xs, paddingBottom: space.lg, paddingHorizontal: space.lg },
  block: { padding: space.lg },
  blockAfter: { paddingTop: 0 },
  stacked: { marginTop: -space.xs },
  button: {
    alignItems: 'center',
    borderRadius: radius.control,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 48,
    overflow: 'hidden',
    paddingHorizontal: space.lg
  },
  tint: { bottom: 0, left: 0, opacity: 0.24, position: 'absolute', right: 0, top: 0 },
  buttonText: {
    fontSize: typeScale.bodyStrong.size,
    fontWeight: '600',
    lineHeight: typeScale.bodyStrong.lineHeight
  },
  question: {
    fontSize: typeScale.bodyStrong.size,
    fontWeight: '700',
    lineHeight: typeScale.bodyStrong.lineHeight,
    marginBottom: space.xs
  }
});
