import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** iPhone says so before the keyboard moves, so a layout can move with it. Android only after. */
const [SHOWN, HIDDEN] =
  Platform.OS === 'ios'
    ? (['keyboardWillShow', 'keyboardWillHide'] as const)
    : (['keyboardDidShow', 'keyboardDidHide'] as const);

export const useKeyboardOpen = (): boolean => {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener(SHOWN, () => setOpen(true));
    const hidden = Keyboard.addListener(HIDDEN, () => setOpen(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return open;
};
