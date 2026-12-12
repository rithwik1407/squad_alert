import dns from 'node:dns';
import net from 'node:net';

/**
 * Outgoing HTTPS from Render: prefer IPv4. Node tries IPv6 addresses first by default, and on hosts without working
 * IPv6 the connection to some services (Telegram's api.telegram.org among them) fails as "fetch failed" now and then.
 * Imported first thing by config.ts, so it applies to every request the API and the worker make.
 */
dns.setDefaultResultOrder('ipv4first');
// When both families are tried, give each address a full second instead of Node's 250 ms.
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') net.setDefaultAutoSelectFamilyAttemptTimeout(1000);

/** "fetch failed" hides the real reason in `cause` (ECONNRESET, ETIMEDOUT, ENETUNREACH...). */
export function networkReason(e: unknown): string {
  const err = e as Error & { cause?: { code?: string; message?: string; errors?: { code?: string }[] } };
  const c = err.cause;
  const code = c?.code ?? c?.errors?.map((x) => x.code).filter(Boolean).join('/') ?? '';
  return code ? `${err.message} (${code})` : c?.message ? `${err.message} (${c.message})` : err.message;
}

const isNetworkError = (e: unknown) => {
  const err = e as Error;
  return err?.name === 'TypeError' || err?.name === 'TimeoutError' || err?.name === 'AbortError' || /fetch failed|socket|ECONN|ETIMEDOUT|EAI_AGAIN/i.test(err?.message ?? '');
};

/**
 * fetch with retries for network failures only (never for HTTP error answers): 3 tries, 1 s then 3 s apart.
 * Each try gets its own timeout. Throws with the underlying reason in the message.
 */
export async function fetchRetry(url: string, init: RequestInit & { timeoutMs?: number } = {}, tries = 3): Promise<Response> {
  const { timeoutMs = 15_000, ...rest } = init;
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      last = e;
      if (!isNetworkError(e) || i === tries - 1) break;
      await new Promise((r) => setTimeout(r, i === 0 ? 1000 : 3000));
    }
  }
  const host = (() => { try { return new URL(url).host; } catch { return 'server'; } })();
  throw new Error(`Could not reach ${host}: ${networkReason(last)}`);
}
