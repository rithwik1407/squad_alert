import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createHmac } from 'node:crypto';

process.env.WHATSAPP_VERIFY_TOKEN = 'rare-verify';
process.env.WHATSAPP_APP_SECRET = 'app-secret';
const { createApp } = await import('../src/app.js');
const { FakeQueue } = await import('./fakes.js');

let server: Server;
let base = '';
beforeAll(async () => {
  server = createApp(() => new FakeQueue()).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/whatsapp/webhook`;
});
afterAll(() => server.close());

describe('WhatsApp webhook', () => {
  it('answers Meta\'s verify check only with the right token', async () => {
    const ok = await fetch(`${base}?hub.mode=subscribe&hub.verify_token=rare-verify&hub.challenge=42`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('42');
    expect((await fetch(`${base}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`)).status).toBe(403);
  });

  it('refuses unsigned calls and accepts signed ones', async () => {
    const body = JSON.stringify({ entry: [] });
    const unsigned = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect(unsigned.status).toBe(401);
    const sig = `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;
    const signed = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body });
    expect(signed.status).toBe(200);
  });
});
