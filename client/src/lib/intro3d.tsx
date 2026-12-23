import { createRoot } from 'react-dom/client';
import { detectQuality } from '@/components/three/shared';

type IntroApi = { start: number; extend: (ms: number) => void; onDone: (fn: () => void) => void };

/**
 * Opening screen in 3D: the HTML intro (index.html) shows at once; here the 3D crest scene loads and fades in over
 * it. If it isn't ready within ~1.5 s it's skipped for this open, so the app never waits for it.
 */
export function startIntro3D() {
  const el = document.getElementById('intro');
  const api = (window as Window & { __rareIntro?: IntroApi }).__rareIntro;
  if (!el || !api) return;
  const quality = detectQuality();
  if (quality === 'still') return;
  void import('@/components/three/HeroScene').then(({ default: HeroScene }) => {
    const stage = el.querySelector('.stage');
    if (!el.isConnected || !stage || performance.now() - api.start > 1500) return;
    const host = document.createElement('div');
    host.className = 'intro3d';
    stage.appendChild(host);
    const root = createRoot(host);
    api.onDone(() => setTimeout(() => root.unmount(), 0));
    root.render(<HeroScene quality={quality} variant="logo" onReady={() => requestAnimationFrame(() => { el.classList.add('has3d'); api.extend(2200); })} />);
  }).catch(() => { /* offline or blocked: the flat intro still plays */ });
}
