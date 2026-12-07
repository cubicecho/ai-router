import { useEffect, useState } from 'react';

/** How often the time ticks while something shown keeps up with it. */
const TICK_MS = 1000;

/**
 * The time, read when the component mounts and every second after while it ticks.
 *
 * @param isTicking - Whether it keeps up: something shown is running, or an age is shown.
 * @returns Epoch milliseconds.
 */
export function useNow(isTicking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!isTicking) {
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [isTicking]);
  return now;
}
