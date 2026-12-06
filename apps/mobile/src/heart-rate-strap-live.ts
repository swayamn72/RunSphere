import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadSavedStrap,
  startStrapLink,
  type StrapLink,
  type StrapLinkStatus,
  type StrapSource,
  type StrapStore
} from './heart-rate-strap-model';

/**
 * The runner's strap during a phone run (ADR-0020 plan 6b). Connects while
 * `active` (recording or paused, so a pause doesn't drop it) and only if a
 * strap was added in "Watches and devices". `bpmAt` gives the heart rate for
 * a GPS point as it is saved; with no strap it is always undefined, and the
 * run records exactly as it did before.
 */
export const useStrapDuringRun = ({
  enabled,
  active,
  accountId,
  source,
  store
}: {
  enabled: boolean;
  active: boolean;
  accountId: string;
  source: StrapSource;
  store: StrapStore;
}) => {
  const link = useRef<StrapLink | undefined>(undefined);
  const [status, setStatus] = useState<StrapLinkStatus>();
  const [bpm, setBpm] = useState<number>();

  useEffect(() => {
    if (!enabled || !active) return;
    let cancelled = false;
    void loadSavedStrap(store, accountId).then((strap) => {
      if (cancelled || !strap) return;
      link.current = startStrapLink({
        source,
        strapId: strap.id,
        onStatus: (next) => {
          if (!cancelled) setStatus(next);
        },
        onBpm: (next) => {
          if (!cancelled) setBpm(next);
        }
      });
    });
    return () => {
      cancelled = true;
      link.current?.stop();
      link.current = undefined;
      setStatus(undefined);
      setBpm(undefined);
    };
  }, [accountId, active, enabled, source, store]);

  const bpmAt = useCallback((at: number) => link.current?.bpmAt(at), []);
  return { bpmAt, status, bpm };
};
