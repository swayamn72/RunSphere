import { useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { radius, space, typeScale } from '@runsphere/ui';
import { crewScenes, type CrewScene } from '../crew-assets';
import { useAppTheme } from '../theme/theme';
import { PrimaryButton } from './primitives';
import { Text } from './Text';

/**
 * A crew scene over a short line and one next step, for a place that has
 * nothing in it yet or something to join. The picture is decorative: the words
 * carry the message.
 */
export function SceneCard({
  scene,
  title,
  body,
  action
}: {
  scene: CrewScene;
  title: string;
  body?: string | undefined;
  action?: { label: string; onPress: () => void } | undefined;
}) {
  const { tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(tokens), [tokens]);
  return (
    <View style={styles.card}>
      <View style={styles.stage}>
        <Image
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          source={crewScenes[scene]}
          resizeMode="contain"
          style={styles.art}
        />
      </View>
      <View style={styles.copy}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {body ? <Text style={styles.body}>{body}</Text> : null}
        {action && (
          <View style={styles.action}>
            <PrimaryButton label={action.label} onPress={action.onPress} />
          </View>
        )}
      </View>
    </View>
  );
}

const createStyles = (t: ReturnType<typeof useAppTheme>['tokens']) =>
  StyleSheet.create({
    card: {
      backgroundColor: t.background.surface,
      borderColor: t.border.subtle,
      borderRadius: radius.sheet,
      borderWidth: 1,
      overflow: 'hidden'
    },
    stage: { alignItems: 'center', backgroundColor: t.zone.ownedFill, paddingTop: space.md },
    art: { aspectRatio: 3 / 2, maxWidth: 300, width: '78%' },
    copy: { gap: space.xs, padding: space.lg },
    title: {
      color: t.text.primary,
      fontSize: typeScale.heading.size,
      fontWeight: '700',
      textAlign: 'center'
    },
    body: { color: t.text.secondary, fontSize: 15, lineHeight: 22, textAlign: 'center' },
    action: { marginTop: space.md }
  });
