import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { radius, space, springs, type SemanticTokens } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { sheetMotion } from './motion';
import { Text } from './Text';

/**
 * The one sheet for choices, confirmations and short explanations: a handle,
 * a title, a scrolling body and actions pinned underneath, over a scrim that
 * closes it. Screens use this instead of drawing their own modal card, so every
 * sheet drags, reads and closes the same way (component plan 4.9).
 *
 * The scrim fades in place while the sheet slides up over it (stage the focus,
 * docs/plans/motion-and-feel.md). `Modal`'s own "slide" moved the scrim up with
 * the sheet, so the Modal doesn't animate and stays mounted until the sheet has
 * left.
 */
export function BottomSheet({
  visible,
  title,
  onClose,
  children,
  actions
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Buttons kept in view under the body, primary first. */
  actions?: React.ReactNode;
}) {
  const { tokens, reduceMotion } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const { height } = useWindowDimensions();
  const timing = sheetMotion(reduceMotion);
  // Mounted outlives `visible` by the length of the closing animation.
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (visible) setMounted(true);
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;
    if (visible) {
      progress.value = timing.slides
        ? withSpring(1, springs.settle)
        : withTiming(1, { duration: timing.openMs });
      return;
    }
    progress.value = withTiming(
      0,
      { duration: timing.closeMs, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(setMounted)(false);
      }
    );
  }, [visible, mounted, progress, timing.slides, timing.openMs, timing.closeMs]);

  const scrimStyle = useAnimatedStyle(() => ({
    // The scrim reaches full strength in openMs even while the spring settles.
    opacity: Math.min(1, progress.value * 1.25)
  }));
  const sheetStyle = useAnimatedStyle(() =>
    timing.slides
      ? { transform: [{ translateY: (1 - progress.value) * height }] }
      : { opacity: progress.value }
  );

  return (
    <Modal transparent animationType="none" visible={mounted} onRequestClose={onClose}>
      <View style={styles.root} pointerEvents={visible ? 'auto' : 'none'}>
        <Animated.View style={[StyleSheet.absoluteFill, scrimStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={styles.scrim}
          />
        </Animated.View>
        <Animated.View accessibilityViewIsModal style={[styles.sheet, sheetStyle]}>
          <View style={styles.handle} />
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {actions ? <View style={styles.actions}>{actions}</View> : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

const createStyles = (t: SemanticTokens) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: 'flex-end' },
    scrim: { ...StyleSheet.absoluteFill, backgroundColor: t.scrim.strong },
    sheet: {
      backgroundColor: t.background.surface,
      borderTopLeftRadius: radius.sheet,
      borderTopRightRadius: radius.sheet,
      maxHeight: '85%',
      paddingBottom: space.xl,
      paddingHorizontal: space.xl,
      paddingTop: space.md
    },
    handle: {
      alignSelf: 'center',
      backgroundColor: t.border.strong,
      borderRadius: radius.pill,
      height: 4,
      marginBottom: space.md,
      width: 40
    },
    title: { color: t.text.primary, fontSize: 20, fontWeight: '700', marginBottom: space.md },
    body: { flexGrow: 0 },
    actions: { gap: space.md, paddingTop: space.lg }
  });
