import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { parseTypedDate, reviewScreen, squadScreen, startDate, draftPlan, type Screen } from '../src/lib/scheduleWizard.js';
import { waScreenMessages } from '../src/routes/whatsapp.js';
import { tgKeyboard } from '../src/routes/telegram.js';
import type { ParsedSchedule } from '../src/lib/schedule.js';
import type { ScheduleDraftDoc } from '../src/models/index.js';

const NOW = new Date('2026-12-12T12:30:00Z'); // 6 PM IST
const schedule: ParsedSchedule = {
  name: 'EG DAILY SCRIMS', type: 'scrim', date: '2026-12-01', dateNote: '',
  matches: [
    { number: 1, time: '22:50', startTime: '22:58', map: 'Erangel' },
    { number: 2, time: '23:30', startTime: '23:38', map: 'Miramar' },
    { number: 3, time: '00:10', startTime: '00:18', map: 'Rondo' },
  ],
};

const draft = (over: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId('6650f0c2a1b2c3d4e5f60718'), schedule, name: 'EG DAILY SCRIMS', type: 'scrim', date: '2099-12-12', dateNote: '01/12/2026',
  notifyOffsetMin: 2, slot: '', squadIds: [], nameOptions: [], awaiting: null, step: 'review', ...over,
}) as unknown as ScheduleDraftDoc;

describe('startDate', () => {
  it('moves a date that has already gone (a post date read as the match date) to today, and says what the image said', () => {
    expect(startDate(schedule, NOW)).toEqual({ date: '2026-12-12', note: '2026-12-01' });
  });
  it('keeps a future date', () => {
    expect(startDate({ ...schedule, date: '2026-12-14' }, NOW)).toEqual({ date: '2026-12-14', note: '' });
  });
});

describe('parseTypedDate', () => {
  it.each([['today', '2026-12-12'], ['Tomorrow', '2026-12-13'], ['13/12', '2026-12-13'], ['14 Dec', '2026-12-14'], ['2026-12-20', '2026-12-20']])(
    '%s -> %s', (raw, want) => expect(parseTypedDate(raw, NOW)).toBe(want));
  it('rejects text that is not a date', () => expect(parseTypedDate('next week sometime', NOW)).toBeNull());
});

describe('draftPlan', () => {
  it('uses the edited date and name; after-midnight matches go to the next day', () => {
    const p = draftPlan({ schedule, name: 'EG T2Q', type: 'tournament', date: '2026-12-12', notifyOffsetMin: 3 });
    expect(p.map((m) => [m.title, m.startAt.toISOString(), m.type, m.notifyOffsetMin])).toEqual([
      ['EG T2Q M1', '2026-12-12T17:20:00.000Z', 'tournament', 3],
      ['EG T2Q M2', '2026-12-12T18:00:00.000Z', 'tournament', 3],
      ['EG T2Q M3', '2026-12-12T18:40:00.000Z', 'tournament', 3],
    ]);
  });
});

const datas = (s: Screen) => s.buttons.flat().map((b) => b.data ?? b.url);

describe('reviewScreen', () => {
  it('shows the details with buttons to change them, and Next', () => {
    const s = reviewScreen(draft());
    expect(s.text).toContain('Name: EG DAILY SCRIMS');
    expect(s.text).toContain('image said "01/12/2026"');
    expect(s.text).toContain('• M3 12:10 AM (after midnight) · Rondo');
    expect(s.text).toContain('Alert: 2 min before IDP');
    const id = '6650f0c2a1b2c3d4e5f60718';
    expect(datas(s)).toEqual(expect.arrayContaining([`w:${id}:dt:0`, `w:${id}:dt:1`, `w:${id}:date`, `w:${id}:name`, `w:${id}:type`, `w:${id}:alert`, `w:${id}:slot`, `w:${id}:next`, `w:${id}:cancel`]));
    for (const d of datas(s)) if (d?.startsWith('w:')) expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64);
  });
});

describe('squadScreen', () => {
  const members = ['A', 'B', 'C', 'D', 'E'].map((x, i) => ({ id: `6650f0c2a1b2c3d4e5f6071${i}`, label: `RARE丨${x}` }));
  it('ticks picked players and counts them', () => {
    const s = squadScreen(draft({ step: 'squad', squadIds: [new Types.ObjectId(members[1].id)] }), members);
    expect(s.text).toContain('1/4 picked');
    expect(s.buttons[0][0].label).toBe('⬜ RARE丨A');
    expect(s.buttons[1][0].label).toBe('✅ RARE丨B');
    expect(s.buttons[1][0].data).toBe('w:6650f0c2a1b2c3d4e5f60718:p:1');
    expect(s.buttons.flat().some((b) => b.label.startsWith('✅ Confirm (1/4)'))).toBe(true);
  });
  it("marks each player's daily availability and lists who said not available", () => {
    const withAvail = members.map((m, i) => ({ ...m, avail: (['full', 'eg', null, 'off', 'maybe'] as const)[i], note: i === 3 ? 'exam tomorrow' : '' }));
    const s = squadScreen(draft({ step: 'squad', squadIds: [] }), withAvail);
    expect(s.buttons[0][0].label).toBe('⬜ RARE丨A · 🔥');
    expect(s.buttons[1][0].label).toBe('⬜ RARE丨B · 🕘 EG');
    expect(s.buttons[2][0].label).toBe('⬜ RARE丨C');
    expect(s.buttons[3][0].label).toBe('⬜ RARE丨D · ❌ not available');
    expect(s.text).toContain('Not available');
    expect(s.text).toContain('RARE丨D ("exam tomorrow")');
    expect(s.text).toContain('You can still pick them');
  });
});

describe('channel rendering', () => {
  const screen: Screen = { text: 'Pick', buttons: [[{ label: 'A', data: 'w:x:p:0' }, { label: 'Open', url: 'https://x.app/m' }], [{ label: 'B', data: 'w:x:p:1' }]] };
  it('Telegram: inline keyboard with callback and link buttons', () => {
    expect(tgKeyboard(screen)).toEqual({ inline_keyboard: [[{ text: 'A', callback_data: 'w:x:p:0' }, { text: 'Open', url: 'https://x.app/m' }], [{ text: 'B', callback_data: 'w:x:p:1' }]] });
  });
  it('WhatsApp: up to 3 taps as reply buttons, links in the text', () => {
    const [msg] = waScreenMessages(screen) as { interactive: { type: string; body: { text: string }; action: { buttons: unknown[] } } }[];
    expect(msg.interactive.type).toBe('button');
    expect(msg.interactive.body.text).toContain('Open: https://x.app/m');
    expect(msg.interactive.action.buttons).toHaveLength(2);
  });
  it('WhatsApp: more than 3 taps become a list of at most 10 rows', () => {
    const big = reviewScreen(draft());
    const msgs = waScreenMessages(big) as { type: string; interactive?: { type: string; action: { sections: { rows: { title: string }[] }[] } } }[];
    const list = msgs.find((m) => m.type === 'interactive')!;
    expect(list.interactive!.type).toBe('list');
    const rows = list.interactive!.action.sections[0].rows;
    expect(rows.length).toBeLessThanOrEqual(10);
    for (const r of rows) expect(r.title.length).toBeLessThanOrEqual(24);
  });
});
