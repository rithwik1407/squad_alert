import { describe, expect, it } from 'vitest';
import { availabilityNote, dayWord } from '../src/lib/availabilityNotify.js';

const NOW = new Date('2026-12-23T15:00:00Z'); // 20:30 IST, 23 Dec

describe('availability notification', () => {
  it('says who, what and when, with the note', () => {
    const n = availabilityNote('t1', 'RARE丨BITTU', '2026-12-23', 'eg', '9:30 PM – 1 AM', NOW);
    expect(n.title).toBe('BITTU · availability');
    expect(n.body).toBe('EG 9–11 PM today · 9:30 PM – 1 AM');
    expect(n.url).toBe('/');
  });
  it('words the day', () => {
    expect(dayWord('2026-12-24', NOW)).toBe('tomorrow');
    expect(dayWord('2026-12-26', NOW)).toMatch(/^on Sat/);
  });
  it('words a custom time window', async () => {
    const { timeRange, time12 } = await import('../src/models/DayAvailability.js');
    expect(time12('21:30')).toBe('9:30 PM');
    expect(time12('00:00')).toBe('12 AM');
    expect(timeRange('21:00', '01:00')).toBe('9 PM – 1 AM');
    expect(timeRange('22:00', '')).toBe('from 10 PM');
    expect(timeRange('', '23:30')).toBe('till 11:30 PM');
    expect(timeRange('', '')).toBe('');
  });
  it('leaves out an empty note and shortens a long one', () => {
    expect(availabilityNote('t1', 'RARE丨V', '2026-12-23', 'off', '  ', NOW).body).toBe('Not available today');
    expect(availabilityNote('t1', 'RARE丨V', '2026-12-23', 'full', 'x'.repeat(120), NOW).body.length).toBeLessThan(120);
  });
});
