import { describe, expect, it } from 'vitest';
import { raceReaders, type VisionTask } from '../src/lib/scorecard.js';

class Final extends Error {}
const task = (parse = (t: string) => t): VisionTask<string> => ({
  prompt: '', jsonHint: '', schema: {}, geminiSchema: {}, parse, isFinal: (e) => e instanceof Final, manual: 'try again', race: true,
});
const after = (ms: number, v: string | Error) => () => new Promise<string>((res, rej) => setTimeout(() => (v instanceof Error ? rej(v) : res(v)), ms));

describe('raceReaders', () => {
  it('takes the first good answer', async () => {
    const out = await raceReaders([{ name: 'slow', run: after(80, 'slow') }, { name: 'fast', run: after(5, 'fast') }], task(), Date.now() + 1000);
    expect(out).toBe('fast');
  });
  it('waits for another reader when the fastest fails', async () => {
    const out = await raceReaders([{ name: 'a', run: after(5, new Error('busy')) }, { name: 'b', run: after(30, 'ok') }], task(), Date.now() + 1000);
    expect(out).toBe('ok');
  });
  it('a final answer ends it', async () => {
    const p = raceReaders([{ name: 'a', run: after(5, 'x') }, { name: 'b', run: after(50, 'ok') }], task(() => { throw new Final('not that screen'); }), Date.now() + 1000);
    await expect(p).rejects.toThrow('not that screen');
  });
  it('with a score, a more complete answer a bit later beats a fast sloppy one', async () => {
    const t = { ...task(), score: (out: string) => out.length, settleMs: 100 };
    const out = await raceReaders([{ name: 'fast', run: after(5, 'ab') }, { name: 'good', run: after(40, 'abc') }], t, Date.now() + 1000);
    expect(out).toBe('abc');
  });
  it('with a score, an answer after the wait is not waited for', async () => {
    const t = { ...task(), score: (out: string) => out.length, settleMs: 20 };
    const out = await raceReaders([{ name: 'fast', run: after(5, 'ab') }, { name: 'slow', run: after(300, 'abcdef') }], t, Date.now() + 1000);
    expect(out).toBe('ab');
  });
  it('with a score, a reader saying "not that screen" does not override a good reading', async () => {
    const t = { ...task((x) => { if (x === 'no') throw new Final('not that screen'); return x; }), score: (out: string) => out.length, settleMs: 50 };
    const out = await raceReaders([{ name: 'a', run: after(5, 'abc') }, { name: 'b', run: after(15, 'no') }], t, Date.now() + 1000);
    expect(out).toBe('abc');
  });

  it('fails only when every reader failed', async () => {
    const p = raceReaders([{ name: 'a', run: after(5, new Error('busy')) }, { name: 'b', run: after(10, new Error('quota')) }], task(), Date.now() + 1000);
    await expect(p).rejects.toThrow(/busy|quota/);
  });
});
