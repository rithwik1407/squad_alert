import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';

/**
 * A schedule photo the captain sent to the Telegram bot or WhatsApp, while they check its details and pick the
 * squad in the chat (or finish it in the app). Nothing is scheduled until they confirm. Kept for 3 days so the
 * admin's Home can show "added from Telegram".
 */
const draftSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    channel: { type: String, enum: ['telegram', 'whatsapp'], required: true },
    /** Telegram chat id, or the WhatsApp number. */
    chatId: { type: String, required: true, index: true },
    /** What the photo said (lib/schedule.ts ParsedSchedule). Times and maps come from here. */
    schedule: { type: Schema.Types.Mixed, required: true },
    // The details the captain can change in the chat (start as read from the photo).
    name: { type: String, default: '' },
    type: { type: String, enum: ['scrim', 'tournament'], default: 'scrim' },
    /** IST date, YYYY-MM-DD. */
    date: { type: String, required: true },
    /** Shown when the date was changed from what the image said. */
    dateNote: { type: String, default: '' },
    notifyOffsetMin: { type: Number, default: 2 },
    slot: { type: String, default: '' },
    squadIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    /** review → squad → done; cancelled; app = finished in the app's bulk form. */
    step: { type: String, enum: ['review', 'squad', 'done', 'cancelled', 'app'], default: 'review', index: true },
    /** Waiting for the captain to type this. */
    awaiting: { type: String, enum: ['date', 'name', 'slot', null], default: null },
    /** Quick picks offered while asking for the name. */
    nameOptions: { type: [String], default: [] },
    /** Telegram message showing the current step, edited as they tap. */
    messageId: { type: Number, default: null },
    batchId: { type: String, default: null },
    matchIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Match' }], default: [] },
    skipped: { type: [String], default: [] },
    /** Hidden from the admin's Home. */
    dismissed: { type: Boolean, default: false },
  },
  { timestamps: true },
);
draftSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 24 * 3600 });

export type ScheduleDraftAttrs = InferSchemaType<typeof draftSchema>;
export type ScheduleDraftDoc = HydratedDocument<ScheduleDraftAttrs>;
export const ScheduleDraft = model('ScheduleDraft', draftSchema);
