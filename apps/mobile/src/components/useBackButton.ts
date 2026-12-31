import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/** Android's back button does what the screen's own back arrow does. Without one it leaves the app. */
export const useBackButton = (onBack: (() => void) | undefined): void => {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  const active = onBack !== undefined;
  useEffect(() => {
    if (!active) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current?.();
      return true;
    });
    return () => listener.remove();
  }, [active]);
};
