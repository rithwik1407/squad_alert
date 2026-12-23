/**
 * A short spark burst where a button is pressed: a few accent-coloured specks animated with the Web Animations
 * API (compositor-only transform/opacity, removed after ~400 ms). Off for reduced motion and while typing.
 */
const SELECTOR = '.btn, .btn-primary, .btn-ghost, button[data-spark]';

export function installSparks() {
  if (typeof window === 'undefined') return () => {};
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onDown = (e: PointerEvent) => {
    if (reduce.matches || e.button !== 0) return;
    const btn = (e.target as Element | null)?.closest?.(SELECTOR) as HTMLElement | null;
    if (!btn || (btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') return;
    const n = 8;
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const d = 18 + Math.random() * 16;
      s.style.cssText = `position:fixed;left:${e.clientX - 2}px;top:${e.clientY - 2}px;width:4px;height:4px;border-radius:9999px;pointer-events:none;z-index:200;` +
        `background:rgb(var(--ember-300));box-shadow:0 0 6px rgb(var(--ember-400))`;
      document.body.appendChild(s);
      const anim = s.animate(
        [{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(.2)`, opacity: 0 }],
        { duration: 360 + Math.random() * 120, easing: 'cubic-bezier(.2,.7,.3,1)' },
      );
      anim.onfinish = () => s.remove();
    }
  };
  document.addEventListener('pointerdown', onDown, { passive: true });
  return () => document.removeEventListener('pointerdown', onDown);
}
