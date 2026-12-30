import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * The team's daily TDM deal: every player plays at least `minMatches` TDM (Arena) matches a day and proves it
 * with a Career Results screenshot. A day without that costs a fine paid to one teammate by UPI, doubling for
 * each day missed in a row (10, 20, 40, ...).
 */

/** One player's proof for one day (IST). Several screenshots add up: matches are counted once by their time. */
const tdmDaySchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** YYYY-MM-DD in IST. */
    date: { type: String, required: true },
    /** "12/27 14:18"-style keys of the TDM matches seen for this day, so the same match never counts twice. */
    matchKeys: { type: [String], default: [] },
    matches: { type: Number, default: 0 },
    done: { type: Boolean, default: false },
    /** The last screenshot sent, made small (JPEG data URL), for the team to look at. */
    image: { type: String, default: '' },
    /** Up to the last 3 screenshots sent for the day (small JPEG data URLs), oldest first. */
    images: { type: [String], default: [] },
  },
  { timestamps: true },
);
tdmDaySchema.index({ teamId: 1, date: 1, userId: 1 }, { unique: true });
export const TdmDay = model('TdmDay', tdmDaySchema);

export const FINE_STATUS = ['owed', 'pending', 'paid', 'waived'] as const;
export type FineStatus = (typeof FINE_STATUS)[number];

/** A missed day. `streak` is how many days in a row were missed up to and including this one. */
const tdmFineSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
    streak: { type: Number, required: true },
    amount: { type: Number, required: true },
    status: { type: String, enum: FINE_STATUS, default: 'owed' },
    paymentId: { type: Schema.Types.ObjectId, ref: 'TdmPayment', default: null },
  },
  { timestamps: true },
);
tdmFineSchema.index({ teamId: 1, userId: 1, date: 1 }, { unique: true });
export const TdmFine = model('TdmFine', tdmFineSchema);

export const PAYMENT_STATUS = ['pending', 'ok', 'rejected'] as const;

/** "I paid": the UPI screenshot for one or more fines, waiting for the receiver (or the admin) to confirm. */
const tdmPaymentSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fineIds: { type: [{ type: Schema.Types.ObjectId, ref: 'TdmFine' }], default: [] },
    dates: { type: [String], default: [] },
    amount: { type: Number, required: true },
    image: { type: String, default: '' },
    status: { type: String, enum: PAYMENT_STATUS, default: 'pending' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
tdmPaymentSchema.index({ teamId: 1, status: 1, createdAt: -1 });
export const TdmPayment = model('TdmPayment', tdmPaymentSchema);

/**
 * The admin's per-player controls. While paused the player isn't asked, fined or locked, and paused days count
 * neither as played nor missed (the run of missed days carries on after resuming). A reset waives what's owed
 * and starts the count again from that day.
 */
const tdmPlayerSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Day the current pause began ('' = not paused). */
    pausedFrom: { type: String, default: '' },
    /** Finished pauses: [from, to) day ranges. */
    pauses: { type: [{ from: String, to: String, _id: false }], default: [] },
    /** After a reset, only days from here count. */
    countFrom: { type: String, default: '' },
    /** The admin's own amount for this player (0 = the team's first fine). It doubles the same way. */
    base: { type: Number, default: 0 },
  },
  { timestamps: true },
);
tdmPlayerSchema.index({ teamId: 1, userId: 1 }, { unique: true });
export const TdmPlayer = model('TdmPlayer', tdmPlayerSchema);

export type TdmDayAttrs = InferSchemaType<typeof tdmDaySchema>;
export type TdmFineAttrs = InferSchemaType<typeof tdmFineSchema>;
