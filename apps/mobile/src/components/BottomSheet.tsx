import type React from 'react';
import type { ComponentProps } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  PanResponder,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native';
import { Pressable } from './Pressable';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated';
import { radius, space, springs, type SemanticTokens } from '@runsphere/ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SurfaceScope, useAppTheme } from '../theme/theme';
import { followDrag, shouldCloseOnDrag, startsCloseDrag } from './drag-model';
import { sheetMotion } from './motion';
import { Text } from './Text';

/** Solid even over a glass screen, so what is behind never shows through the words. */
export function BottomSheet(props: ComponentProps<typeof SolidSheet>) {
  return (
    <SurfaceScope glass={false}>
      <SolidSheet {...props} />
    </SurfaceScope>
  );
}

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
 *
 * Drag the handle or title down and the sheet follows your finger and the scrim
 * lightens; let go far enough (or flick) and it closes, otherwise it settles
 * back. Dragging up stretches a little and springs back (tip 4).
 */
function SolidSheet({
  visible,
  title,
  onClose,
  onDismiss,
  inline = false,
  children,
  actions
}: {
  visible: boolean;
  title: string | React.ReactElement;
  onClose: () => void;
  /** Called after the closing animation, so the host can release the content. */
  onDismiss?: () => void;
  /** At the app root, keep the sheet below the animated run detail layer. */
  inline?: boolean;
  children: React.ReactNode;
  /** Buttons kept in view under the body, primary first. */
  actions?: React.ReactNode;
}) {
  const { tokens, reduceMotion } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const timing = sheetMotion(reduceMotion);
  // Mounted outlives `visible` by the length of the closing animation.
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  /** How far the sheet has been dragged down, in dp. Reset each time it opens. */
  const dragY = useSharedValue(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => startsCloseDrag(gesture.dy, gesture.dx),
        onPanResponderMove: (_event, gesture) => {
          dragY.value = followDrag(gesture.dy, reduceMotionRef.current);
        },
        onPanResponderRelease: (_event, gesture) => {
          // Closing leaves the sheet where the finger let go and slides on from there.
          if (shouldCloseOnDrag(gesture.dy, gesture.vy)) onCloseRef.current();
          else dragY.value = withSpring(0, springs.settle);
        },
        onPanResponderTerminate: () => {
          dragY.value = withSpring(0, springs.settle);
        }
      }),
    [dragY]
  );

  const finishClosing = useCallback(() => {
    setMounted(false);
    onDismissRef.current?.();
  }, []);

  useEffect(() => {
    if (visible) setMounted(true);
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;
    if (visible) {
      dragY.value = 0;
      progress.value = timing.slides
        ? withSpring(1, springs.settle)
        : withTiming(1, { duration: timing.openMs });
      return;
    }
    progress.value = withTiming(
      0,
      { duration: timing.closeMs, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(finishClosing)();
      }
    );
  }, [
    visible,
    mounted,
    progress,
    dragY,
    timing.slides,
    timing.openMs,
    timing.closeMs,
    finishClosing
  ]);

  const scrimStyle = useAnimatedStyle(() => ({
    // The scrim reaches full strength in openMs even while the spring settles.
    // and lightens as the sheet is dragged away.
    opacity:
      Math.min(1, progress.value * 1.25) * (1 - Math.min(Math.max(dragY.value, 0) / height, 0.6))
  }));
  const sheetStyle = useAnimatedStyle(() =>
    timing.slides
      ? { transform: [{ translateY: (1 - progress.value) * height + dragY.value }] }
      : { opacity: progress.value, transform: [{ translateY: dragY.value }] }
  );

  const content = (
    <View style={styles.root} pointerEvents={visible ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, scrimStyle]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          quiet
          onPress={onClose}
          style={styles.scrim}
        />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }, sheetStyle]}
      >
        <View {...drag.panHandlers} style={styles.grabArea}>
          <View style={styles.handle} />
          {typeof title === 'string' ? (
            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
          ) : (
            title
          )}
        </View>
        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
        {actions ? <View style={styles.actions}>{actions}</View> : null}
      </Animated.View>
    </View>
  );
  if (inline) return mounted ? content : null;
  return (
    <Modal transparent animationType="none" visible={mounted} onRequestClose={onClose}>
      {content}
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
      paddingHorizontal: space.xl,
      paddingTop: space.md
    },
    /** Handle and title: the part you drag. Reaches up into the sheet's top padding. */
    grabArea: { marginTop: -space.md, paddingTop: space.md },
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
