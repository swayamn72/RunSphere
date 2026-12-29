import { useState, type ComponentProps } from 'react';
import { Pressable as NativePressable } from 'react-native';

/**
 * The app's touchable. It dims while a finger is on it, so every control
 * answers at once (docs/plans/motion-and-feel.md, tip 10); React Native's own
 * shows nothing unless each screen remembers to ask.
 *
 * A `style` function draws its own pressed look and is left alone. Pass
 * `quiet` for a surface that isn't a control, like the scrim behind a sheet.
 */
export function Pressable({
  style,
  quiet = false,
  onPressIn,
  onPressOut,
  ...props
}: ComponentProps<typeof NativePressable> & { quiet?: boolean }) {
  const [pressed, setPressed] = useState(false);
  if (quiet || typeof style === 'function')
    return (
      <NativePressable {...props} style={style} onPressIn={onPressIn} onPressOut={onPressOut} />
    );
  return (
    <NativePressable
      {...props}
      onPressIn={(event) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      style={pressed ? [style, { opacity: 0.6 }] : style}
    />
  );
}
