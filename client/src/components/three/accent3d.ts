import { useEffect, useState } from 'react';
import { Color } from 'three';

/* The player's accent colour for 3D scenes. Only imported by lazily loaded scenes (three.js lives there). */

export type Accent = { c300: Color; c400: Color; c500: Color; c600: Color; c700: Color };

/** The current --ember-* CSS variables (R G B triplets) as three.js colours. Never hard-coded. */
export function readAccent(): Accent {
  const css = getComputedStyle(document.documentElement);
  const col = (n: number) => {
    const [r, g, b] = css.getPropertyValue(`--ember-${n}`).trim().split(/\s+/).map(Number);
    return new Color(r / 255, g / 255, b / 255).convertSRGBToLinear();
  };
  return { c300: col(300), c400: col(400), c500: col(500), c600: col(600), c700: col(700) };
}

/** The accent, re-read whenever the player switches colour (data-accent on <html>). */
export function useAccent(): Accent {
  const [a, setA] = useState(readAccent);
  useEffect(() => {
    const mo = new MutationObserver(() => setA(readAccent()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-accent', 'style', 'class'] });
    return () => mo.disconnect();
  }, []);
  return a;
}

