import { useCallback, useEffect, useRef, useState } from 'react';
import { CONFIRM_HOLD_MS } from './motion';

/**
 * A button's short "done" state: call `confirm()` when an action worked and
 * pass `confirmed` to `PrimaryButton`. It clears itself after CONFIRM_HOLD_MS,
 * and calling again restarts the hold.
 */
export function useConfirm(holdMs = CONFIRM_HOLD_MS): {
  confirmed: boolean;
  confirm: () => void;
} {
  const [confirmed, setConfirmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const confirm = useCallback(() => {
    clearTimeout(timer.current);
    setConfirmed(true);
    timer.current = setTimeout(() => setConfirmed(false), holdMs);
  }, [holdMs]);
  return { confirmed, confirm };
}
