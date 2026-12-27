import { describe, expect, it } from 'vitest';
import { addDays, fineAmount, finesToMake, isOverdue, isTdm, payBy, pausedOn, rowDate, tdmMatchesByDay, tdmMatchesOn, toCareerRows } from '../src/lib/tdm.js';

describe('TDM fines', () => {
  it('doubles for each missed day in a row', () => {
    expect([1, 2, 3, 4].map((s) => fineAmount(10, s))).toEqual([10, 20, 40, 80]);
  });

  it('makes a fine for each missed day, resetting after a played day', () => {
    const r = finesToMake({ from: '2026-12-25', until: '2026-12-31', done: new Set(['2026-12-27']), existing: new Set(), base: 10 });
    expect(r.make).toEqual([
      { date: '2026-12-25', streak: 1, amount: 10 },
      { date: '2026-12-26', streak: 2, amount: 20 },
      { date: '2026-12-28', streak: 1, amount: 10 },
      { date: '2026-12-29', streak: 2, amount: 20 },
      { date: '2026-12-30', streak: 3, amount: 40 },
    ]);
    expect(r.streak).toBe(3);
  });

  it('keeps days that already have a fine and counts them in the run', () => {
    const r = finesToMake({ from: '2026-12-28', until: '2026-12-30', done: new Set(), existing: new Set(['2026-12-28']), base: 10 });
    expect(r.make).toEqual([{ date: '2026-12-29', streak: 2, amount: 20 }]);
  });

  it('makes nothing before the start or for today', () => {
    expect(finesToMake({ from: '2026-12-28', until: '2026-12-28', done: new Set(), existing: new Set(), base: 10 }).make).toEqual([]);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('paying later', () => {
  it('gives 4 days to pay, then the due is overdue', () => {
    expect(payBy('2026-12-25')).toBe('2026-12-29');
    expect(isOverdue('2026-12-25', '2026-12-29')).toBe(false);
    expect(isOverdue('2026-12-25', '2026-12-30')).toBe(true);
  });
});

describe('admin amount for a player', () => {
  it('starts at the amount set and doubles the same way', () => {
    const r = finesToMake({ from: '2026-12-27', until: '2026-12-30', done: new Set(), existing: new Set(), base: 50 });
    expect(r.make.map((f) => f.amount)).toEqual([50, 100, 200]);
  });
});

describe('pausing a player', () => {
  const ctl = { pausedFrom: '', pauses: [{ from: '2026-12-26', to: '2026-12-28' }], countFrom: '', base: 0 };

  it('knows which days were paused', () => {
    expect(['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'].map((d) => pausedOn(ctl, d))).toEqual([false, true, true, false]);
    expect(pausedOn({ ...ctl, pausedFrom: '2026-12-30' }, '2027-01-02')).toBe(true);
  });

  it('skips paused days and carries the run on after resuming', () => {
    const r = finesToMake({ from: '2026-12-25', until: '2026-12-30', done: new Set(), existing: new Set(), base: 10, paused: (d) => pausedOn(ctl, d) });
    expect(r.make).toEqual([
      { date: '2026-12-25', streak: 1, amount: 10 },
      { date: '2026-12-28', streak: 2, amount: 20 },
      { date: '2026-12-29', streak: 3, amount: 40 },
    ]);
  });
});

describe('Career Results screenshot', () => {
  const rows = toCareerRows(JSON.stringify({
    isCareerResults: true,
    rows: [
      { mode: 'Arena', detail: 'Squad-Arena Training: Warehouse', date: '12/26', time: '14:18', result: 'Victory' },
      { mode: 'Arena', detail: 'Squad-Arena Training: Warehouse', date: '12/26', time: '14:13', result: 'Failed' },
      { mode: 'Arena', detail: 'Squad-Arena Training: Warehouse', date: '12/26', time: '14:08', result: 'Victory' },
      { mode: 'Ranked Classic Mode (TPP)', detail: 'Squad-Livik', date: '12/25', time: '19:45', result: 'SSS' },
    ],
  }));

  it('counts TDM (Arena) matches on the day, not classic', () => {
    expect(isTdm(rows[0])).toBe(true);
    expect(isTdm(rows[3])).toBe(false);
    expect(tdmMatchesOn(rows, '2026-12-26').keys).toHaveLength(3);
  });

  it('says which other days the TDM matches were from', () => {
    const r = tdmMatchesOn(rows, '2026-12-27');
    expect(r.keys).toEqual([]);
    expect(r.otherDays).toEqual(['2026-12-26']);
  });

  it('groups TDM matches by day so earlier missed days can be proved', () => {
    const m = tdmMatchesByDay(rows, '2026-12-27');
    expect([...m.keys()]).toEqual(['2026-12-26']);
    expect(m.get('2026-12-26')).toHaveLength(3);
  });

  it('a paid run is not charged again: the next missed day just doubles (10, 20 paid → 40)', () => {
    const r = finesToMake({ from: '2026-12-25', until: '2026-12-28', done: new Set(), existing: new Set(['2026-12-25', '2026-12-26']), base: 10 });
    expect(r.make).toEqual([{ date: '2026-12-27', streak: 3, amount: 40 }]);
  });

  it('counts the same match once', () => {
    const twice = [...rows, rows[0]];
    expect(tdmMatchesOn(twice, '2026-12-26').keys).toHaveLength(3);
  });

  it('puts a December row read in January in last year', () => {
    expect(rowDate('India-12/31 22:10', '2027-01-01')).toBe('2026-12-31');
    expect(rowDate('12/26', '2026-12-27')).toBe('2026-12-26');
  });

  it('refuses something that is not the results list', () => {
    expect(() => toCareerRows('{"isCareerResults": false, "rows": []}')).toThrow(/Career Results/);
  });
});
