import { useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { totalMemory } from 'expo-device';
import { turfRetentionMsForMemory } from './turf-retention-model';

/** Keep the native map for quick tab switches, then release it while hidden. */
export function TurfTabRetention({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [kept, setKept] = useState(visible);
  if (visible && !kept) setKept(true);

  useEffect(() => {
    if (visible || !kept) return;
    const release = () => setKept(false);
    const timer = setTimeout(release, turfRetentionMsForMemory(totalMemory));
    const memoryWarning = AppState.addEventListener('memoryWarning', release);
    return () => {
      clearTimeout(timer);
      memoryWarning.remove();
    };
  }, [visible, kept]);

  return visible || kept ? children : null;
}
