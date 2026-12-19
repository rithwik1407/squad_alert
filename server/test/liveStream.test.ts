import { describe, expect, it } from 'vitest';
import { liveToken, readLiveToken } from '../src/lib/liveStream.js';
import { signToken } from '../src/middleware/auth.js';

describe('live stream token', () => {
  it('round-trips the user and team', () => {
    expect(readLiveToken(liveToken('u1', 't1'))).toEqual({ userId: 'u1', teamId: 't1' });
  });
  it('refuses login tokens and junk', () => {
    expect(readLiveToken(signToken('u1'))).toBeNull();
    expect(readLiveToken('nope')).toBeNull();
    expect(readLiveToken('')).toBeNull();
  });
});

describe('live stream', () => {
  it('pushes the revision on connect and again after touchTeam', async () => {
    const { vi } = await import('vitest');
    const models = await import('../src/models/index.js');
    let rev = 1000;
    const chain = (v: unknown) => ({ select: () => ({ lean: async () => v }), sort: () => ({ select: () => ({ lean: async () => v }) }) });
    vi.spyOn(models.User, 'findById').mockImplementation((() => chain({ teamId: 't1', status: 'active' })) as never);
    vi.spyOn(models.Team, 'findById').mockImplementation((() => chain({ liveRevAt: new Date(rev) })) as never);
    vi.spyOn(models.Match, 'findOne').mockImplementation((() => chain(null)) as never);
    vi.spyOn(models.Team, 'updateOne').mockImplementation((async () => { rev += 5; return {}; }) as never);
    const express = (await import('express')).default;
    const { liveStreamHandler } = await import('../src/lib/liveStream.js');
    const { touchTeam } = await import('../src/lib/liveSync.js');
    const app = express();
    app.get('/live', (req, res) => void liveStreamHandler(req, res));
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/live?t=${liveToken('u1', 't1')}`, { signal: ctrl.signal });
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    let text = '';
    const readUntil = async (s: string) => { while (!text.includes(s)) text += new TextDecoder().decode((await reader.read()).value); };
    await readUntil('data: 1000');
    await touchTeam('t1');
    await readUntil('data: 1005');
    ctrl.abort();
    server.close();
    vi.restoreAllMocks();
  });
});
