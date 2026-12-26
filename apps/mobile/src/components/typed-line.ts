import { useEffect, useState } from 'react';

/** How fast the bubble's line types on, in characters per second. */
export const TYPE_RATE = 55;

/**
 * Rho's line typing on. With reduce motion, or once done, it is the whole
 * line. Screen readers get the whole line from the start (see the overlay).
 */
export const useTypedLine = (line: string, reduceMotion: boolean): string => {
  const [shown, setShown] = useState(reduceMotion ? line.length : 0);
  useEffect(() => {
    if (reduceMotion) {
      setShown(line.length);
      return;
    }
    setShown(0);
    const started = Date.now();
    const timer = setInterval(() => {
      const next = Math.min(line.length, Math.ceil(((Date.now() - started) / 1_000) * TYPE_RATE));
      setShown(next);
      if (next >= line.length) clearInterval(timer);
    }, 30);
    return () => clearInterval(timer);
  }, [line, reduceMotion]);
  return line.slice(0, shown);
};
