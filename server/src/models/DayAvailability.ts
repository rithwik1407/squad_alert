import { Schema, model } from 'mongoose';

/** Daily scrim availability choices, in the order the app shows them. */
export const DAY_CHOICES = ['full', 'eg', 'late', 'maybe', 'off'] as const;
export type DayChoice = (typeof DAY_CHOICES)[number];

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
  },
  { timestamps: true },
);
dayAvailabilitySchema.index({ teamId: 1, date: 1, userId: 1 }, { unique: true });
export const DayAvailability = model('DayAvailability', dayAvailabilitySchema);
