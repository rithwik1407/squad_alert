/** Opening BGMI (Battlegrounds Mobile India) from the app. */

export const BGMI_PACKAGE = 'com.pubg.imobile';

export type Platform = 'android' | 'ios' | 'other';
export function platform(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): Platform {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document)) return 'ios';
  return 'other';
}

/** Only Android lets a web page launch another app by its package. iPhone and computers get no button. */
export const canOpenBgmi = (p: Platform = platform()) => p === 'android';

/** The small Android helper app (android-launcher/) that opens BGMI. Built by GitHub Actions. */
export const LAUNCHER_PACKAGE = 'gg.rare.squadsync.bgmi';
export const LAUNCHER_APK_URL = import.meta.env.VITE_BGMI_LAUNCHER_URL
  || 'https://github.com/rithwik1407/squad_alert/releases/download/bgmi-launcher/squadsync-bgmi-launcher.apk';

/**
 * Chrome won't start another app from a web page by its package (that is why the old button reopened SquadSync).
 * It does open an app that accepts a link, so the button opens our helper (squadsync-bgmi://open), which starts
 * BGMI. Without the helper Android comes back to `backTo` with ?nolaunch=1, where we offer it. Never the Play Store.
 */
export function bgmiLink(backTo = typeof location === 'undefined' ? '/' : location.href) {
  const back = new URL(backTo, typeof location === 'undefined' ? 'https://localhost' : location.origin);
  back.searchParams.set('nolaunch', '1');
  return `intent://open#Intent;scheme=squadsync-bgmi;package=${LAUNCHER_PACKAGE};S.browser_fallback_url=${encodeURIComponent(back.toString())};end`;
}

/** Copy (best effort) then open BGMI. Must run inside a tap so the browser allows both. */
export async function copyAndOpenBgmi(text?: string | null) {
  if (text) await navigator.clipboard?.writeText(text).catch(() => undefined);
  window.location.href = bgmiLink();
}
