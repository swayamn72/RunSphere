import { StyleSheet, View } from 'react-native';
import { radius, space } from '@runsphere/ui';
import { useAppTheme } from '../theme/theme';
import { Text } from './Text';
import { useTypedLine } from './typed-line';

/**
 * A line from a mascot, typing itself on. Screen readers get it whole. A `\n`
 * keeps a small bubble narrow, close to whoever is talking.
 */
export function SpeechBubble({ line, small = false }: { line: string; small?: boolean }) {
  const { reduceMotion, tokens } = useAppTheme();
  const typed = useTypedLine(line, reduceMotion);
  const text = [styles.text, small && styles.textSmall, { color: tokens.text.primary }];
  return (
    <View
      accessible
      accessibilityLabel={line.replace('\n', ' ')}
      style={[
        styles.bubble,
        small && styles.bubbleSmall,
        { backgroundColor: tokens.background.surfaceRaised, borderColor: tokens.border.subtle }
      ]}
    >
      {/* The whole line holds the bubble's size while it types on. */}
      <Text style={[text, styles.ghost]}>{line}</Text>
      <Text style={[text, styles.typed, small && styles.typedSmall]}>{typed}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { borderRadius: radius.sheet, borderWidth: 1, flexShrink: 1, padding: space.lg },
  bubbleSmall: { padding: space.md },
  text: { fontSize: 20, fontWeight: '700', lineHeight: 26 },
  textSmall: { fontSize: 15, lineHeight: 21 },
  ghost: { opacity: 0 },
  typed: { left: space.lg, position: 'absolute', right: space.lg, top: space.lg },
  typedSmall: { left: space.md, right: space.md, top: space.md }
});
