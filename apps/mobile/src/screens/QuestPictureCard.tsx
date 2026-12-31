import { memo, useEffect, useId, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { radius, space, springs } from '@runsphere/ui';
import { CrewMascot } from '../components/CrewMascot';
import { GlowEdge } from '../components/GlowEdge';
import { Icon } from '../components/Icon';
import { MovingMascot } from '../components/MovingMascot';
import { Pressable } from '../components/Pressable';
import { Text } from '../components/Text';
import { questBackdropArt } from '../quest-assets';
import { questPictureColours, questPictureShade } from '../theme/quest-picture';
import { useAppTheme } from '../theme/theme';
import type { QuestCard } from './quest-list-model';

/** Four fit under the header of a common phone (390 by 844). */
export const QUEST_CARD_HEIGHT = 140;
const MASCOT = 152;
/** Only the cards on screen first hop in one after the other. */
const STAGGERED = 4;

/**
 * One quest: its picture, a mascot stepping out of it, and the least you need
 * to choose (ADR-0037). The picture is staff's, or one of the app's backdrops
 * when there is none or it doesn't load.
 */
export const QuestPictureCard = memo(function QuestPictureCard({
  card,
  index,
  pictureUrl,
  onSelect
}: {
  card: QuestCard;
  index: number;
  pictureUrl: string | undefined;
  onSelect: (quest: QuestCard['quest']) => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const own = pictureUrl && pictureUrl !== failedUrl ? pictureUrl : undefined;
  const taken = card.progress === 'taken';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={card.accessibilityLabel}
      accessibilityHint="Opens the quest"
      onPress={() => onSelect(card.quest)}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.frame}>
        <Image
          accessible={false}
          source={own ? { uri: own } : questBackdropArt[card.backdrop]}
          resizeMode="cover"
          style={styles.picture}
          {...(own ? { onError: () => setFailedUrl(own) } : {})}
        />
        {taken && <GlowEdge corner={radius.sheet} />}
      </View>
      {card.badge && (
        <View style={styles.badge}>
          {card.badge.icon && (
            <Icon
              name={card.badge.icon}
              size={14}
              color={
                card.badge.icon === 'check' ? questPictureColours.done : questPictureColours.text
              }
            />
          )}
          <Text style={styles.badgeText}>{card.badge.label}</Text>
        </View>
      )}
      <View style={styles.words}>
        <Shade />
        <Text numberOfLines={2} style={styles.title}>
          {card.quest.title}
        </Text>
        <Text style={styles.facts}>{card.facts}</Text>
      </View>
      <View pointerEvents="none" style={styles.mascot}>
        <HopIn delay={Math.min(index, STAGGERED) * 70}>
          {/* The quest you're on is the one that moves: a list of them would be noise. */}
          {taken ? (
            <MovingMascot character={card.mascot} size={MASCOT} />
          ) : (
            <CrewMascot
              character={card.mascot}
              size={MASCOT}
              accessibility={{ mode: 'decorative' }}
            />
          )}
        </HopIn>
      </View>
    </Pressable>
  );
});

/** Grows from the feet once, when the card first shows. */
function HopIn({ delay, children }: { delay: number; children: React.ReactNode }) {
  const { reduceMotion } = useAppTheme();
  const shown = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) return;
    shown.value = withDelay(delay, withSpring(1, springs.pop));
    return () => cancelAnimation(shown);
  }, [delay, reduceMotion, shown]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, shown.value * 3),
    transform: [{ scale: 0.6 + shown.value * 0.4 }]
  }));
  return <Animated.View style={[styles.hop, style]}>{children}</Animated.View>;
}

/** Dark only behind the words, so the rest of the picture keeps its colour. */
function Shade() {
  const id = `shade${useId().replace(/\W/g, '')}`;
  return (
    <View pointerEvents="none" style={styles.shade}>
      <Svg width="100%" height="100%" accessible={false}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            {questPictureShade.map(({ offset, opacity }) => (
              <Stop
                key={offset}
                offset={offset}
                stopColor={questPictureColours.shade}
                stopOpacity={opacity}
              />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  // Grows with large text instead of cutting it off.
  card: { justifyContent: 'space-between', minHeight: QUEST_CARD_HEIGHT },
  pressed: { opacity: 0.85 },
  frame: {
    backgroundColor: questPictureColours.base,
    borderRadius: radius.sheet,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0
  },
  picture: {
    bottom: 0,
    height: '100%',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    width: '100%'
  },
  badge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: questPictureColours.pill,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 5,
    marginLeft: space.md,
    marginTop: space.md,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  badgeText: { color: questPictureColours.text, fontSize: 12, fontWeight: '600' },
  words: {
    marginTop: 'auto',
    paddingBottom: space.md,
    paddingLeft: space.lg,
    paddingRight: MASCOT - 8,
    // The shade fades in over this before the words start.
    paddingTop: space.xxl
  },
  shade: {
    borderBottomLeftRadius: radius.sheet,
    borderBottomRightRadius: radius.sheet,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0
  },
  title: {
    color: questPictureColours.text,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
    lineHeight: 22
  },
  facts: { color: questPictureColours.text, fontSize: 13, fontWeight: '500', lineHeight: 19 },
  // Feet on the card, leaves above its top edge.
  mascot: { bottom: 2, position: 'absolute', right: -2 },
  hop: { transformOrigin: '50% 95%' }
});
