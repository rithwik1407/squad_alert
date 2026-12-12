import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createHmac } from 'node:crypto';

process.env.TWILIO_ACCOUNT_SID = 'AC_test';
process.env.TWILIO_AUTH_TOKEN = 'tw-secret';
process.env.PUBLIC_API_URL = '';
const { alertVars, twilioSignatureOk, waAddress } = await import('../src/notifications/twilioWhatsApp.js');
const { numberedScreen, menuPick } = await import('../src/routes/twilio.js');
const { createApp } = await import('../src/app.js');
const { FakeQueue } = await import('./fakes.js');

describe('alert template values', () => {
  it('puts the match and room in {{1}} and the time in {{2}}', () => {
    const v = alertVars({
      title: '🎮 EG Daily Scrims M1', body: 'EG Daily Scrims M1 · Erangel · 10:50 PM. Join the lobby now. Room: 1234567 / Pass: rare',
      url: '/', matchId: 'm', tag: 'match-m',
    });
    expect(v).toEqual({ 1: 'EG Daily Scrims M1, Erangel, Room: 1234567 / Pass: rare', 2: '10:50 PM' });
  });
  it('formats the address', () => expect(waAddress('919391065691')).toBe('whatsapp:+919391065691'));
});

describe('numbered menus', () => {
  const screen = { text: 'Pick', buttons: [[{ label: 'A', data: 'w:x:p:0' }, { label: 'Open', url: 'https://x.app' }], [{ label: 'B', data: 'w:x:p:1' }]] };
  it('numbers the choices and writes links out', () => {
    const { text, choices } = numberedScreen(screen);
    expect(text).toContain('1 · A\n2 · B');
    expect(text).toContain('Open: https://x.app');
    expect(choices).toEqual(['w:x:p:0', 'w:x:p:1']);
  });
  it('maps a number reply to the choice', () => {
    expect(menuPick('2', ['a', 'b'])).toBe('b');
    expect(menuPick(' 1 ', ['a'])).toBe('a');
    expect(menuPick('3', ['a', 'b'])).toBeNull();
    expect(menuPick('joining', ['a'])).toBeNull();
  });
});

const sign = (url: string, params: Record<string, string>, token = 'tw-secret') =>
  createHmac('sha1', token).update(url + Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('base64');

describe('twilioSignatureOk', () => {
  it('accepts Twilio\'s signature and rejects others', () => {
    const p = { Body: 'hi', From: 'whatsapp:+919391065691' };
    expect(twilioSignatureOk('https://api.test/api/whatsapp/twilio', p, sign('https://api.test/api/whatsapp/twilio', p))).toBe(true);
    expect(twilioSignatureOk('https://api.test/api/whatsapp/twilio', p, sign('https://api.test/api/whatsapp/twilio', p, 'other'))).toBe(false);
    expect(twilioSignatureOk('https://api.test/api/whatsapp/twilio', p, undefined)).toBe(false);
  });
});

describe('Twilio webhook', () => {
  let server: Server;
  let base = '';
  beforeAll(async () => {
    server = createApp(() => new FakeQueue()).listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());

  it('refuses unsigned posts and answers signed ones with empty TwiML', async () => {
    const params = { MessageSid: 'SM1', From: 'whatsapp:+10000000000', Body: 'join happy-tiger', NumMedia: '0' };
    const body = new URLSearchParams(params).toString();
    const headers = { 'content-type': 'application/x-www-form-urlencoded' };
    expect((await fetch(`${base}/api/whatsapp/twilio`, { method: 'POST', headers, body })).status).toBe(403);
    const url = `${base}/api/whatsapp/twilio`;
    const ok = await fetch(url, { method: 'POST', headers: { ...headers, 'x-twilio-signature': sign(url, params) }, body });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('<Response></Response>');
  });
});

describe('alert template values (room update)', () => {
  it('reads "Room ID: … / Slot" from room alerts', () => {
    const v = alertVars({ title: '🔑 Room for EG M2', body: 'Miramar · 11:30 PM. Room ID: 987 / Pass: x1 / Slot: 12. Open BGMI and join.', url: '/', matchId: 'm', tag: 'room-m' });
    expect(v[1]).toBe('Room for EG M2, Miramar, Room ID: 987 / Pass: x1 / Slot: 12');
    expect(v[2]).toBe('11:30 PM');
  });
});
