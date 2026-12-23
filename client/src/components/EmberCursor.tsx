import { useEffect, useRef } from 'react';

/*
 * Desktop ember crosshair. The pointer itself is the browser's own cursor (CSS cursor: url(...)), so it moves as
 * fast as a normal mouse; it is rebuilt from the --ember-* accent whenever the player changes colour. Only the soft
 * glow, the short trail and the click spark are drawn, on one fixed canvas that sleeps when the mouse is still.
 * Phones, touch screens and reduced motion get none of it.
 */

function rgbVar(n: number) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--ember-${n}`).trim().split(/\s+/).map(Number);
  return v.length === 3 && v.every((x) => Number.isFinite(x)) ? v as [number, number, number] : [255, 138, 31] as [number, number, number];
}

function cursorSvg(color: string, pointer: boolean) {
  // 32x32 crosshair with a dark outline for contrast on light images; the "pointer" version adds a ring.
  const stroke = (d: string, w: number, c: string) => `<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
  const arms = 'M16 3v8M16 21v8M3 16h8M21 16h8';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">`
    + stroke(arms, 4, 'rgba(0,0,0,.75)') + stroke(arms, 2, color)
    + (pointer ? `<circle cx="16" cy="16" r="7" stroke="rgba(0,0,0,.75)" stroke-width="4" fill="none"/><circle cx="16" cy="16" r="7" stroke="${color}" stroke-width="2" fill="none"/>` : '')
    + `<circle cx="16" cy="16" r="2.2" fill="rgba(0,0,0,.75)"/><circle cx="16" cy="16" r="1.4" fill="${color}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16`;
}

function applyCursor() {
  const [r, g, b] = rgbVar(400);
  const c = `rgb(${r},${g},${b})`;
  const root = document.documentElement.style;
  root.setProperty('--cursor', `${cursorSvg(c, false)}, crosshair`);
  root.setProperty('--cursor-pointer', `${cursorSvg(c, true)}, pointer`);
}

export function EmberCursor() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!fine.matches) return;
    applyCursor();
    document.documentElement.classList.add('ember-cursor');
    const mo = new MutationObserver(applyCursor);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent'] });
    const cleanup = () => { mo.disconnect(); document.documentElement.classList.remove('ember-cursor'); };
    if (reduce.matches) return cleanup;

    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    let dpr = 1; let w = 0; let h = 0;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const trail: { x: number; y: number; t: number }[] = [];
    const sparks: { x: number; y: number; vx: number; vy: number; t: number }[] = [];
    let mx = -100; let my = -100; let raf = 0; let lastMove = 0;
    let color = rgbVar(400);
    const accentMo = new MutationObserver(() => { color = rgbVar(400); });
    accentMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent'] });

    const draw = (now: number) => {
      raf = 0;
      ctx.clearRect(0, 0, w, h);
      const [r, g, b] = color;
      // Trail: fading segments behind the pointer (last ~140 ms).
      while (trail.length && now - trail[0].t > 140) trail.shift();
      for (let i = 1; i < trail.length; i++) {
        const a = 1 - (now - trail[i].t) / 140;
        ctx.strokeStyle = `rgba(${r},${g},${b},${a * 0.5})`;
        ctx.lineWidth = 2.5 * a;
        ctx.beginPath(); ctx.moveTo(trail[i - 1].x, trail[i - 1].y); ctx.lineTo(trail[i].x, trail[i].y); ctx.stroke();
      }
      // Glow around the crosshair, fading out ~600 ms after the mouse stops.
      const still = now - lastMove;
      const ga = Math.max(0, 1 - still / 600);
      if (ga > 0) {
        const grad = ctx.createRadialGradient(mx, my, 0, mx, my, 26);
        grad.addColorStop(0, `rgba(${r},${g},${b},${0.28 * ga})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = grad; ctx.fillRect(mx - 26, my - 26, 52, 52);
      }
      // Click spark.
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]; const age = (now - s.t) / 320;
        if (age >= 1) { sparks.splice(i, 1); continue; }
        const e = 1 - (1 - age) ** 3;
        const x = s.x + s.vx * e; const y = s.y + s.vy * e;
        ctx.strokeStyle = `rgba(${r},${g},${b},${1 - age})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x - s.vx * 0.18, y - s.vy * 0.18); ctx.lineTo(x, y); ctx.stroke();
      }
      if (trail.length > 1 || ga > 0 || sparks.length) raf = requestAnimationFrame(draw);
    };
    const kick = () => { if (!raf && document.visibilityState === 'visible') raf = requestAnimationFrame(draw); };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      mx = e.clientX; my = e.clientY; lastMove = performance.now();
      trail.push({ x: mx, y: my, t: lastMove });
      if (trail.length > 24) trail.shift();
      kick();
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const t = performance.now();
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; sparks.push({ x: e.clientX, y: e.clientY, vx: Math.cos(a) * 22, vy: Math.sin(a) * 22, t }); }
      kick();
    };
    const onLeave = () => { mx = my = -100; trail.length = 0; };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(raf);
      accentMo.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('resize', resize);
      cleanup();
    };
  }, []);
  return <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 z-[300] hidden h-full w-full [@media(hover:hover)_and_(pointer:fine)]:block motion-reduce:!hidden" />;
}
