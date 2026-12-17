/**
 * Keeps the last error lines the server printed, so the Sentinel ops check (GET /api/ops/health) can show
 * what went wrong recently without reading Render's logs. Nothing is stored on disk; it resets on restart.
 */
export interface OpsError { at: string; message: string }

const MAX = 50;
const buffer: OpsError[] = [];
let installed = false;

export function recordError(message: string, at = new Date()) {
  buffer.push({ at: at.toISOString(), message: message.slice(0, 300) });
  if (buffer.length > MAX) buffer.splice(0, buffer.length - MAX);
}

export function recentErrors(sinceMs?: number, now = Date.now()): OpsError[] {
  if (!sinceMs) return [...buffer];
  return buffer.filter((e) => now - Date.parse(e.at) <= sinceMs);
}

export function clearErrors() { buffer.length = 0; }

const text = (args: unknown[]) => args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ');

/** Copy every console.error line into the buffer (the line is still printed as before). */
export function installErrorBuffer() {
  if (installed) return;
  installed = true;
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try { recordError(text(args)); } catch { /* never break logging */ }
    original(...args);
  };
}

/** Lets the ops check see whether the in-process alert worker is running. */
let workerRef: { isRunning(): boolean } | null = null;
export function setWorker(w: { isRunning(): boolean } | null) { workerRef = w; }
export function workerRunning(): boolean | null { return workerRef ? workerRef.isRunning() : null; }
