import { useEffect, useMemo, useState } from 'react';
import {
  AppState,
  Linking,
  Modal,
  NativeModules,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View
} from 'react-native';
import { radius, space, type SemanticTokens, typeScale } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import type { MobileApiClient } from '../api-client';
import { Text } from './Text';
import { Icon } from './Icon';

interface UpdateInfo {
  availableBuild: number;
  installedBuild: number;
  dismissedBuild: number;
}

type UpdateOffer = UpdateInfo & { required: boolean };

interface PlayUpdateModule {
  check(): Promise<UpdateInfo | null>;
  dismiss(build: number): void;
}

const packageId = 'com.runsphere.app';

export function useAppUpdate(eligible: boolean, api: MobileApiClient) {
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [dismissedBuild, setDismissedBuild] = useState<number>();
  const play =
    Platform.OS === 'android' && !__DEV__
      ? (NativeModules.TurfrAppUpdate as PlayUpdateModule | undefined)
      : undefined;

  useEffect(() => {
    if (!eligible || !play) {
      setOffer(null);
      return;
    }
    let currentCheck = 0;
    const check = async () => {
      const request = ++currentCheck;
      const result = await play.check().catch(() => null);
      if (currentCheck !== request) return;
      if (!result || result.availableBuild <= result.installedBuild) {
        setOffer(null);
        return;
      }
      const policy = await api.getAndroidUpdatePolicy().catch(() => undefined);
      if (currentCheck !== request) return;
      const minimumBuild = policy?.minimumBuild ?? 0;
      const required =
        result.installedBuild < minimumBuild && result.availableBuild >= minimumBuild;
      setOffer({ ...result, required });
    };
    if (AppState.currentState === 'active' || AppState.currentState == null) void check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      currentCheck += 1;
      subscription.remove();
    };
  }, [api, eligible, play]);

  const visible = Boolean(
    eligible &&
    offer &&
    (offer.required || offer.availableBuild !== (dismissedBuild ?? offer.dismissedBuild))
  );
  return {
    visible,
    required: offer?.required ?? false,
    dismiss: () => {
      if (!offer || offer.required) return;
      setDismissedBuild(offer.availableBuild);
      play?.dismiss(offer.availableBuild);
    }
  };
}

export function AppUpdateDialog({ visible, required, dismiss }: ReturnType<typeof useAppUpdate>) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);

  async function openStore() {
    setOpening(true);
    setOpenFailed(false);
    try {
      await Linking.openURL(`market://details?id=${packageId}`).catch(() =>
        Linking.openURL(`https://play.google.com/store/apps/details?id=${packageId}`)
      );
    } catch {
      setOpenFailed(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <Modal transparent animationType="fade" visible={visible} onRequestClose={dismiss}>
      <View style={styles.backdrop}>
        <ScrollView bounces={false} contentContainerStyle={styles.center}>
          <View accessibilityViewIsModal style={styles.card}>
            <View style={styles.icon}>
              <Icon name="download" color={tokens.text.primary} />
            </View>
            <Text accessibilityRole="header" style={styles.title}>
              {required ? 'Update required' : 'Update available'}
            </Text>
            <Text style={styles.body}>
              {required
                ? 'Update TURFR to keep using the app.'
                : 'Get the latest version of TURFR.'}
            </Text>
            {openFailed ? (
              <Text accessibilityLiveRegion="polite" style={styles.body}>
                Couldn’t open Google Play. Try again.
              </Text>
            ) : null}
            <View style={styles.actions}>
              {required ? null : (
                <Pressable accessibilityRole="button" onPress={dismiss} style={styles.button}>
                  <Text style={styles.label}>Later</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: opening, busy: opening }}
                disabled={opening}
                onPress={openStore}
                style={({ pressed }) => [
                  styles.button,
                  styles.primary,
                  (pressed || opening) && styles.primaryPressed
                ]}
              >
                <Text style={styles.primaryLabel}>{opening ? 'Opening…' : 'Update now'}</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: t.scrim.strong },
    center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: space.xl },
    card: {
      width: '100%',
      maxWidth: 440,
      padding: space.xl,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border.subtle,
      borderRadius: radius.sheet,
      backgroundColor: t.background.surface
    },
    title: { fontSize: typeScale.title.size, fontWeight: '700', color: t.text.primary },
    icon: {
      alignSelf: 'flex-start',
      padding: space.sm,
      marginBottom: space.md,
      borderRadius: radius.control,
      backgroundColor: t.background.surfaceInset
    },
    body: { marginTop: space.sm, fontSize: typeScale.body.size, color: t.text.secondary },
    actions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'flex-end',
      gap: space.sm,
      marginTop: space.lg
    },
    button: {
      minHeight: 48,
      justifyContent: 'center',
      paddingHorizontal: space.lg,
      borderRadius: radius.control
    },
    primary: { backgroundColor: t.action.primary },
    primaryPressed: { backgroundColor: t.action.primaryPressed },
    label: { fontSize: typeScale.bodyStrong.size, fontWeight: '600', color: t.text.primary },
    primaryLabel: { fontSize: typeScale.bodyStrong.size, fontWeight: '600', color: t.text.onAccent }
  });
