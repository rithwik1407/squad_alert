import { describe, expect, it } from 'vitest';
import { allowedDays } from '../src/routes/availability.js';
import { DAY_CHOICES } from '../src/models/DayAvailability.js';

describe('daily availability', () => {
  it('allows today (IST) and the next 6 days', () => {
    // 23 Dec 2026, 20:30 UTC is already 24 Dec in India.
    const days = allowedDays(new Date('2026-12-23T20:30:00Z'));
    expect(days).toHaveLength(7);
    expect(days[0]).toBe('2026-12-24');
    expect(days[6]).toBe('2026-12-30');
  });
  it('rolls over month and year ends', () => {
    expect(allowedDays(new Date('2026-12-29T10:00:00Z')).slice(2, 4)).toEqual(['2026-12-31', '2027-01-01']);
  });
  it('offers the three asked-for choices plus late and maybe', () => {
    expect(DAY_CHOICES).toEqual(['full', 'eg', 'late', 'maybe', 'off']);
  });
});
