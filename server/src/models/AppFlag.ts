import { Schema, model } from 'mongoose';

/** Small server-wide values that must survive restarts (e.g. "WhatsApp was unlocked on ..."). */
const flagSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
export const AppFlag = model('AppFlag', flagSchema);
