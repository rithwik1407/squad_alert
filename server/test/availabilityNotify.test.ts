import { describe, expect, it } from 'vitest';
import { availabilityNote, dayWord } from '../src/lib/availabilityNotify.js';

const NOW = new Date('2026-12-23T15:00:00Z'); // 20:30 IST, 23 Dec

describe('availability notification', () => {
  it('says who, what and when, with the note', () => {
    const n = availabilityNote('t1', 'RARE丨BITTU', '2026-12-23', 'eg', 'free after 9:30', NOW);
    expect(n.title).toBe('BITTU · availability');
    expect(n.body).toBe('EG 9–11 PM today · "free after 9:30"');
    expect(n.url).toBe('/');
  });
  it('words the day', () => {
    expect(dayWord('2026-12-24', NOW)).toBe('tomorrow');
    expect(dayWord('2026-12-26', NOW)).toMatch(/^on Sat/);
  });
  it('leaves out an empty note and shortens a long one', () => {
    expect(availabilityNote('t1', 'RARE丨V', '2026-12-23', 'off', '  ', NOW).body).toBe('Not available today');
    expect(availabilityNote('t1', 'RARE丨V', '2026-12-23', 'full', 'x'.repeat(120), NOW).body.length).toBeLessThan(120);
  });
});
