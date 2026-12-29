import { useEffect, useEffectEvent } from 'react';

/**
 * Calls `step` once per animation frame while `running`, with the milliseconds since the last one.
 * After a pause of the browser the bench goes on where it was, instead of rushing to catch up.
 */
export function useFrames(running: boolean, step: (elapsed: number) => void): void {
  const onFrame = useEffectEvent(step);
  useEffect(() => {
    if (!running) return;
    let request = 0;
    let last: number | null = null;
    const tick = (time: number) => {
      onFrame(last === null ? 0 : Math.min(100, Math.max(0, time - last)));
      last = time;
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [running]);
}
