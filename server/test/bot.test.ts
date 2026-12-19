import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { parseCommand } from '../src/lib/botCommands.js';
import { planFromSchedule, importSummary, type ImportResult } from '../src/lib/scheduleImport.js';
import { refuseReason } from '../src/lib/botSchedule.js';
import { signedByMeta, waImageOf, waMessagesOf, waUndoOf } from '../src/routes/whatsapp.js';
import { tgImageOf } from '../src/routes/telegram.js';
import type { ParsedSchedule } from '../src/lib/schedule.js';

const sched: ParsedSchedule = {
  name: 'EG Daily Scrims', type: 'scrim', date: '2026-12-12', dateNote: '',
  matches: [
    { number: 2, time: '23:30', startTime: '23:40', map: 'Miramar' },
    { number: 1, time: '22:50', startTime: '23:00', map: 'Erangel' },
    { number: 3, time: '00:10', startTime: '00:20', map: 'TBD' },
  ],
};

describe('planFromSchedule', () => {
  it('puts each match at its IDP time in IST, after-midnight ones on the next day, sorted', () => {
    const p = planFromSchedule(sched, 3);
    expect(p.map((m) => [m.title, m.startAt.toISOString(), m.map, m.notifyOffsetMin])).toEqual([
      ['EG Daily Scrims M1', '2026-12-12T17:20:00.000Z', 'Erangel', 3],
      ['EG Daily Scrims M2', '2026-12-12T18:00:00.000Z', 'Miramar', 3],
      ['EG Daily Scrims M3', '2026-12-12T18:40:00.000Z', 'TBD', 3],
    ]);
    expect(p[0]).toMatchObject({ type: 'scrim', tournamentName: 'EG Daily Scrims' });
  });
});

describe('importSummary', () => {
  it('lists added matches and what was skipped', () => {
    const plan = planFromSchedule(sched);
    const r: ImportResult = {
      schedule: sched, batchId: 'b', past: [plan[0]], duplicates: [plan[1]],
      created: [{ ...plan[2], notifyOffsetMin: 2 }] as unknown as ImportResult['created'],
    };
    const text = importSummary(r, 'https://x.app/matches');
    expect(text).toContain('Added 1 match from EG Daily Scrims');
    expect(text).toContain('12:10 AM · EG Daily Scrims M3');
    expect(text).toContain('Already in the app: 11:30 PM');
    expect(text).toContain('time already passed: 10:50 PM');
    expect(text).toContain('https://x.app/matches');
  });
});

describe('parseCommand', () => {
  it.each([
    ['joining', { kind: 'joining' }],
    ["I'm joining", { kind: 'joining' }],
    ['/joining', { kind: 'joining' }],
    ['in', { kind: 'invite', response: 'in' }],
    ["I'm out", { kind: 'invite', response: 'out' }],
    ['/matches@SquadBot', { kind: 'matches' }],
    ['help', { kind: 'help' }],
  ])('%s', (text, want) => expect(parseCommand(text)).toEqual(want));

  it('reads room details as organisers post them', () => {
    expect(parseCommand('ID: 1234567 PASS: rare21')).toEqual({ kind: 'room', roomId: '1234567', roomPassword: 'rare21', slot: undefined, matchNo: undefined });
    expect(parseCommand('Room ID 9876543\nPassword 77\nSlot 12\nM2')).toMatchObject({ roomId: '9876543', roomPassword: '77', slot: '12', matchNo: 2 });
  });

  it('reads a whole organiser post from Discord', () => {
    const post = [
      'EPIGROTIVE DAILY SCRIMS', 'MAP ~ ERANGEL', 'Match 1', '**ID -**2474654', 'PASS - EG01', 'LAST KICK - 9:16 PM', 'START - 9:18 PM',
      'TEAMS ARE REQUESTED TO JOIN 2 MINUTES BEFORE THE START TIME', 'POV recording is a must! We may ask for \'Raw Pov\' with the IMEI number anytime.',
      'NO SS = NO POINTS', '<@&1569013030455349440>', 'https://www.youtube.com/live/dXK-oaoue5c?si=xbtrwEVID4gGZ5pI',
    ].join('\n');
    expect(parseCommand(post)).toMatchObject({ kind: 'room', roomId: '2474654', roomPassword: 'EG01', matchNo: 1, startTime: '9:18 PM' });
  });

  it.each([
    ['2474654\nEG01', '2474654', 'EG01'],
    ['2474654 EG01', '2474654', 'EG01'],
    ['Idp 2534440\nPass EG02', '2534440', 'EG02'],
    ['IDP:2534440 PWD:77', '2534440', '77'],
    ['Room id - 1234567, password - rare_1', '1234567', 'rare_1'],
    ['*ID* 1234567 _PASS_ x9', '1234567', 'x9'],
    ['2474654', '2474654', undefined],
  ])('reads room details from %j', (text, roomId, roomPassword) => {
    expect(parseCommand(text)).toMatchObject({ kind: 'room', roomId, roomPassword });
  });

  it('ignores ordinary chat', () => {
    expect(parseCommand('gg 12 kills')).toBeNull();
    expect(parseCommand('lets go 9pm')).toBeNull();
    expect(parseCommand('did you see the 1234 kills')).toBeNull();
    expect(parseCommand('gg bro')).toBeNull();
  });
});

describe('refuseReason', () => {
  it('only lets a linked captain on a team add matches', () => {
    expect(refuseReason(null, 'telegram')).toMatch(/not linked/);
    expect(refuseReason({ _id: 1, role: 'player', teamId: 't' }, 'whatsapp')).toMatch(/Only the captain/);
    expect(refuseReason({ _id: 1, role: 'captain', teamId: 't' }, 'whatsapp')).toBeNull();
  });
});

describe('WhatsApp webhook helpers', () => {
  const body = { entry: [{ changes: [
    { field: 'messages', value: { messages: [
      { id: 'w1', from: '919391065691', type: 'image', image: { id: 'media1', mime_type: 'image/jpeg' } },
      { id: 'w2', from: '919391065691', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'undo:123e4567-e89b-12d3-a456-426614174000' } } },
    ] } },
    { field: 'messages', value: { statuses: [{ id: 's' }] } },
  ] }] };

  it('pulls out messages, photos and undo taps', () => {
    const [img, btn] = waMessagesOf(body);
    expect(waMessagesOf(body)).toHaveLength(2);
    expect(waImageOf(img)).toBe('media1');
    expect(waUndoOf(btn)).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(waImageOf({ id: 'x', from: '1', type: 'document', document: { id: 'd', mime_type: 'application/pdf' } })).toBeNull();
  });

  it('checks Meta\'s signature when an app secret is set', () => {
    const raw = Buffer.from('{"a":1}');
    const sig = `sha256=${createHmac('sha256', 'shh').update(raw).digest('hex')}`;
    expect(signedByMeta(raw, sig, 'shh')).toBe(true);
    expect(signedByMeta(raw, sig, 'other')).toBe(false);
    expect(signedByMeta(raw, undefined, 'shh')).toBe(false);
    expect(signedByMeta(raw, undefined, '')).toBe(true);
  });
});

describe('tgImageOf', () => {
  it('takes the largest photo, or an image sent as a file', () => {
    expect(tgImageOf({ message_id: 1, chat: { id: 1 }, photo: [{ file_id: 'small' }, { file_id: 'big' }] })).toEqual({ fileId: 'big', mime: 'image/jpeg' });
    expect(tgImageOf({ message_id: 1, chat: { id: 1 }, document: { file_id: 'f', mime_type: 'image/png' } })).toEqual({ fileId: 'f', mime: 'image/png' });
    expect(tgImageOf({ message_id: 1, chat: { id: 1 }, document: { file_id: 'f', mime_type: 'video/mp4' } })).toBeNull();
  });
});

describe('WhatsApp unlock watch', () => {
  it('only reacts to the delivery report of its own check', async () => {
    const { onWhatsAppStatus } = await import('../src/lib/whatsappWatch.js');
    // No id or an unrelated status: returns before touching the database.
    await expect(onWhatsAppStatus({ status: 'sent' })).resolves.toBeUndefined();
    await expect(onWhatsAppStatus({ id: 'x', status: 'sent' })).resolves.toBeUndefined();
  });
});

describe('pickAccount (one phone, two accounts)', () => {
  it('uses the captain account for captain actions and the player account for player actions', async () => {
    const { pickAccount } = await import('../src/lib/botSchedule.js');
    const both = [{ ign: 'RARE丨ADMIN', role: 'captain' }, { ign: 'RARE丨BITTU', role: 'player' }];
    expect(pickAccount(both, 'captain')?.ign).toBe('RARE丨ADMIN');
    expect(pickAccount(both, 'player')?.ign).toBe('RARE丨BITTU');
    expect(pickAccount([both[1]], 'captain')?.ign).toBe('RARE丨BITTU');
    expect(pickAccount([], 'player')).toBeNull();
  });
});
