import { useCallback, useRef } from 'react';

/**
 * Light 3D tilt with a moving light edge for cards (mouse / pen only; touch gets a small press from CSS).
 * Writes CSS variables on the element in one rAF per frame: --rx / --ry (degrees) and --mx / --my (light position).
 * Pair with the .tilt class from index.css.
 */
export function useTilt<T extends HTMLElement>(max = 7) {
  const raf = useRef(0);
  const onPointerMove = useCallback((e: React.PointerEvent<T>) => {
    if (e.pointerType === 'touch') return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width; const y = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      el.style.setProperty('--ry', `${(x - 0.5) * max * 2}deg`);
      el.style.setProperty('--rx', `${(0.5 - y) * max * 2}deg`);
      el.style.setProperty('--mx', `${x * 100}%`);
      el.style.setProperty('--my', `${y * 100}%`);
      el.dataset.tilting = '1';
    });
  }, [max]);
  const onPointerLeave = useCallback((e: React.PointerEvent<T>) => {
    cancelAnimationFrame(raf.current);
    const el = e.currentTarget;
    el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg');
    delete el.dataset.tilting;
  }, []);
  return { onPointerMove, onPointerLeave };
}

/** Run chart / number animations only on first appearance, not on every live refresh. */
export function useFirstRun(ms = 1600) {
  const start = useRef(performance.now());
  return performance.now() - start.current < ms;
}
