import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { GAME_ROLES, ROLES, USER_STATUS } from './constants.js';
import { config } from '../config.js';

const notifyPrefsSchema = new Schema(
  {
    push: { type: Boolean, default: true },
    telegram: { type: Boolean, default: true },
    whatsapp: { type: Boolean, default: true },
    /** Team chat messages as notifications. */
    chat: { type: Boolean, default: true },
    /** Teammates' daily scrim availability as notifications. */
    availability: { type: Boolean, default: true },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    ign: { type: String, required: true, trim: true },
    bgmiId: { type: String, trim: true, default: '' },
    role: { type: String, enum: ROLES, default: 'player' },
    /** In-game role (IGL, Assaulter...). Empty until the player picks one in Settings. */
    gameRole: { type: String, enum: [...GAME_ROLES, ''], default: '' },
    /** 'pending' = registered, waiting for the admin to approve. Pending users can't sign in. */
    status: { type: String, enum: USER_STATUS, default: 'active', index: true },
    avatar: { type: String, default: '' },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', default: null },
    fcmTokens: { type: [String], default: [] },
    telegramChatId: { type: String, default: null },
    telegramLinkToken: { type: String, default: null, index: true },
    /** Which bot this account's Telegram messages use: 'player' = the second bot (admin who also plays). */
    telegramBot: { type: String, enum: ['main', 'player'], default: 'main' },
    whatsappNumber: { type: String, default: null },
    notifyPrefs: { type: notifyPrefsSchema, default: () => ({}) },
    /** App tap / opening sounds turned off. Players need the admin's approval for this. */
    soundsOff: { type: Boolean, default: false },
    /** When a player asked to turn sounds off (pending the admin's approval); null when no request is open. */
    soundsOffRequestedAt: { type: Date, default: null },
    /** App accent colour, so it follows the account to every phone and laptop. '' = default (ember). */
    accent: { type: String, enum: ['', 'ember', 'cyan', 'lime', 'pink', 'violet', 'red'], default: '' },
  },
  { timestamps: true },
);

userSchema.set('toJSON', {
  transform: (_doc, ret: Record<string, unknown>) => {
    delete ret.passwordHash;
    delete ret.telegramLinkToken;
    delete ret.__v;
    ret.isAdmin = typeof ret.email === 'string' && ret.email === config.adminEmail;
    ret.telegramLinked = Boolean(ret.telegramChatId);
    ret.whatsappLinked = Boolean(ret.whatsappNumber);
    ret.pushEnabled = Array.isArray(ret.fcmTokens) && ret.fcmTokens.length > 0;
    delete ret.fcmTokens;
    delete ret.telegramChatId;
    return ret;
  },
});

export type UserAttrs = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<UserAttrs>;
export const User = model('User', userSchema);

export const isAdmin = (u: { email?: string | null } | null | undefined) => Boolean(u?.email) && u!.email === config.adminEmail;
