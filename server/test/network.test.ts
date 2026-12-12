import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRetry, networkReason } from '../src/lib/network.js';

const netErr = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('fetchRetry', () => {
  it('retries a dropped connection and returns the answer', async () => {
    vi.useFakeTimers();
    const f = vi.fn().mockRejectedValueOnce(netErr()).mockResolvedValueOnce(new Response('ok'));
    vi.stubGlobal('fetch', f);
    const p = fetchRetry('https://api.telegram.org/x');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await (await p).text()).toBe('ok');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('gives up after 3 tries with the real reason', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(netErr()));
    const p = fetchRetry('https://api.telegram.org/x').catch((e) => e as Error);
    await vi.advanceTimersByTimeAsync(5000);
    expect(((await p) as Error).message).toBe('Could not reach api.telegram.org: fetch failed (ECONNRESET)');
  });

  it('does not retry an HTTP error answer', async () => {
    const f = vi.fn().mockResolvedValue(new Response('no', { status: 400 }));
    vi.stubGlobal('fetch', f);
    expect((await fetchRetry('https://x.test/')).status).toBe(400);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('networkReason', () => {
  it('shows the code hidden in cause', () => expect(networkReason(netErr())).toBe('fetch failed (ECONNRESET)'));
});
