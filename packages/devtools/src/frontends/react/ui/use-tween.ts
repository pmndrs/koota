import type { RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Eases the shown value toward `target` whenever `target` changes identity. Setting
 * `immediateRef` to true before changing the target snaps instead, for direct manipulation.
 */
export function useTween<T>(
  target: T,
  lerp: (from: T, to: T, t: number) => T,
  immediateRef?: RefObject<boolean>
): T {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);

  useEffect(() => {
    if (shownRef.current === target) return;
    if (immediateRef?.current || prefersReducedMotion()) {
      shownRef.current = target;
      setShown(target);
      return;
    }

    const from = shownRef.current;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 320);
      const eased = 1 - (1 - t) ** 3;
      const next = t >= 1 ? target : lerp(from, target, eased);
      shownRef.current = next;
      setShown(next);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, lerp, immediateRef]);

  return shown;
}
