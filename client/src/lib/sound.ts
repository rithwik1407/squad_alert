/**
 * Team RARE UI sounds: a short tap sound on every option (menu items, buttons, tabs, choices...) and a longer one
 * when the app opens. Web Audio, decoded once, so it plays with no delay and can overlap on fast taps.
 *
 * Browsers only allow sound after the person has touched the page. So the opening sound plays straight away where
 * the browser allows it (an installed app the player uses often), and otherwise on their first tap in the first few
 * seconds (e.g. tapping the intro), instead of that tap's own sound.
 *
 * Sounds on / off lives on the account (players need the admin's approval to turn them off); the app keeps a
 * local copy (setSoundsLocal) so the very first sound after opening already follows it.
 */
const KEY = 'squadsync-sound';
const TAP_URL = '/sounds/tap.mp3';
const OPEN_URL = '/sounds/open.mp3';
const OPEN_WINDOW_MS = 8_000;

/** What counts as "an option": anything you tap to do or choose something. Text fields don't click. */
const TARGETS = 'a[href], button, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="option"], summary, label:has(input[type="checkbox"]), label:has(input[type="radio"])';

let ctx: AudioContext | null = null;
const buffers: Partial<Record<'tap' | 'open', AudioBuffer>> = {};
let loading: Promise<void> | null = null;
let lastTap = 0;
let openPendingAt = 0;

export function soundsOn() {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
/** Mirror the account's setting on this device (called whenever the session loads or changes). */
export function setSoundsLocal(on: boolean) {
  const was = soundsOn();
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* storage blocked */ }
  if (on && !was) void playTap(true);
}

function audio() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC({ latencyHint: 'interactive' });
  }
  return ctx;
}

function load() {
  const ac = audio();
  if (!ac) return Promise.resolve();
  loading ??= Promise.all(([['tap', TAP_URL], ['open', OPEN_URL]] as const).map(async ([k, url]) => {
    try {
      const data = await (await fetch(url)).arrayBuffer();
      buffers[k] = await ac.decodeAudioData(data);
    } catch { /* offline first time or unsupported: just no sound */ }
  })).then(() => undefined);
  return loading;
}

function play(kind: 'tap' | 'open', volume: number) {
  const ac = audio();
  const buf = buffers[kind];
  if (!ac || !buf) return false;
  if (ac.state === 'suspended') void ac.resume();
  const src = ac.createBufferSource();
  const gain = ac.createGain();
  gain.gain.value = volume;
  src.buffer = buf;
  src.connect(gain).connect(ac.destination);
  src.start();
  return true;
}

export async function playTap(force = false) {
  if (!force && !soundsOn()) return;
  const now = performance.now();
  if (now - lastTap < 45) return; // one sound per tap, even if two handlers fire
  lastTap = now;
  await load();
  play('tap', 0.55);
}

async function tryOpenSound() {
  if (!soundsOn()) return;
  await load();
  const ac = audio();
  if (ac && ac.state === 'running' && play('open', 0.7)) return;
  // Not allowed yet: play it on the first tap if that comes soon after opening.
  openPendingAt = performance.now();
}

/** Wire up once from main.tsx. */
export function installSounds() {
  if (typeof window === 'undefined') return;
  // Start fetching right away (no sound yet), so the first tap is instant.
  setTimeout(() => void tryOpenSound(), 0);
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !soundsOn()) return;
    const el = (e.target as Element | null)?.closest?.(TARGETS) as HTMLElement | null;
    const ac = audio();
    if (ac && ac.state === 'suspended') void ac.resume();
    if (openPendingAt) {
      const fresh = performance.now() - openPendingAt < OPEN_WINDOW_MS;
      openPendingAt = 0;
      if (fresh) { void load().then(() => play('open', 0.7)); lastTap = performance.now(); return; }
    }
    if (!el || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('[data-no-sound]')) return;
    void playTap();
  };
  // Pointer down (not click) so the sound lands with the finger, not after it lifts.
  document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
  // Keyboard: Enter / Space on a focused option.
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element | null)?.closest?.(TARGETS)) void playTap();
  }, { capture: true });
  // Back from the background after a while counts as opening the app again.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 5 * 60_000 && soundsOn()) void load().then(() => { if (!play('open', 0.7)) openPendingAt = performance.now(); });
  });
}
