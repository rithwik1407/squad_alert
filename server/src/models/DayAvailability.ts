import { Schema, model } from 'mongoose';

/** Daily scrim availability choices, in the order the app shows them. */
export const DAY_CHOICES = ['full', 'eg', 'late', 'maybe', 'off'] as const;
export type DayChoice = (typeof DAY_CHOICES)[number];

/** '21:30' → '9:30 PM'. */
export function time12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The custom window in words: '9:30 PM – 1 AM', 'from 9 PM', 'till 11 PM', or ''. */
export function timeRange(from?: string | null, to?: string | null) {
  if (from && to) return `${time12(from)} – ${time12(to)}`;
  if (from) return `from ${time12(from)}`;
  if (to) return `till ${time12(to)}`;
  return '';
}

/**
 * A player's availability for scrims on one day (IST date), separate from per-match check-ins:
 * full scrims, only EG (9–11 PM), late scrims (11 PM+), maybe, or not available.
 */
const dayAvailabilitySchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** IST day, YYYY-MM-DD. */
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    choice: { type: String, enum: DAY_CHOICES, required: true },
    note: { type: String, default: '', maxlength: 80 },
    /** Optional custom time window, 'HH:MM' (24 h, IST). `to` may be after midnight (e.g. 01:00). */
    from: { type: String, default: '', match: /^(|[01]\d:[0-5]\d|2[0-3]:[0-5]\d)$/ },
    to: { type: String, default: '', match: /^(|[01]\d:[0-5]\d|2[0-3]:[0-5]\d)$/ },
  },
  { timestamps: true },
);
dayAvailabilitySchema.index({ teamId: 1, date: 1, userId: 1 }, { unique: true });
export const DayAvailability = model('DayAvailability', dayAvailabilitySchema);
