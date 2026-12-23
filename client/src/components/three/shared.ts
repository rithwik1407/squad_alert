import { useEffect, useState, type RefObject } from 'react';

/* Shared plumbing for every 3D scene: when to pause, and when to fall back to a still. No three.js here, so it stays out of the main bundle. */

export type Quality = 'full' | 'lite' | 'still';

function webglOK() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

/**
 * full: everything. lite: a weaker phone, fewer particles (never lower sharpness). still: no WebGL or
 * reduced motion, so the page shows a still picture of the same scene instead.
 */
export function detectQuality(): Quality {
  if (typeof window === 'undefined') return 'still';
  // Manual override, e.g. localStorage 'squadsync-3d' = 'full' | 'lite' | 'still' (also ?3d=full in the address).
  try {
    const forced = new URLSearchParams(location.search).get('3d') ?? localStorage.getItem('squadsync-3d');
    if (forced === 'full' || forced === 'lite' || forced === 'still') return forced === 'still' || webglOK() ? forced : 'still';
  } catch { /* storage blocked */ }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'still';
  if (!webglOK()) return 'still';
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  if (cores <= 2 || mem <= 2) return 'still';
  if (cores <= 4 || mem <= 4) return 'lite';
  return 'full';
}

export function useQuality(): Quality {
  const [q] = useState(detectQuality);
  return q;
}

/** Real pixel density: up to 3x on phones, 2x on desktop. Sharpness is never the thing we cut. */
export function maxDpr() {
  const phone = window.matchMedia('(pointer: coarse)').matches;
  return Math.min(window.devicePixelRatio || 1, phone ? 3 : 2);
}

/** True while a pop-up (Radix dialog, sheet, drawer) is open anywhere on the page. */
function dialogOpen() {
  return Boolean(document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [vaul-drawer][data-state="open"]'));
}

/**
 * Should this scene's animation run? Stops when the element is off screen, the tab is hidden
 * or a dialog is open. Scenes use it to set frameloop 'never'.
 */
export function useRunning(ref: RefObject<Element>) {
  const [visible, setVisible] = useState(true);
  const [tabShown, setTabShown] = useState(() => document.visibilityState === 'visible');
  const [dialog, setDialog] = useState(dialogOpen);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const onVis = () => setTabShown(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    const mo = new MutationObserver(() => setDialog(dialogOpen()));
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
    return () => { document.removeEventListener('visibilitychange', onVis); mo.disconnect(); };
  }, []);
  return visible && tabShown && !dialog;
}

/** Wait until the page has painted and the browser is idle, so 3D never delays the first view. */
export function useAfterIdle(delay = 0) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let id: number | undefined;
    const go = () => { id = window.setTimeout(() => setReady(true), delay); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    const hasRic = typeof w.requestIdleCallback === 'function';
    const h = hasRic ? w.requestIdleCallback!(go, { timeout: 1200 }) : window.setTimeout(go, 200);
    return () => {
      if (hasRic) w.cancelIdleCallback?.(h); else clearTimeout(h);
      if (id) clearTimeout(id);
    };
  }, [delay]);
  return ready;
}
