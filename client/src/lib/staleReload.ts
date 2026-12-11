/**
 * After a new deploy, a phone that kept SquadSync open (or reopened it from the home screen hours later)
 * can still run the old version, whose page files no longer exist. Loading one then fails.
 * Reload once to pick up the new version instead of leaving the person on an error card.
 * The timestamp guard stops a reload loop if the failure is something else (e.g. no internet).
 */
const KEY = 'squadsync:stale-reload-at';

export function isChunkError(message: string) {
  return /Loading chunk|dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch dynamically/i.test(message);
}

/** Reloads the page and returns true, unless we already did so in the last minute. */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Storage blocked: still reload once; the error card shows if it happens again.
  }
  window.location.reload();
  return true;
}
