import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { config } from './config.js';
import { ah, errorHandler } from './middleware/handlers.js';
import { authRouter } from './routes/auth.js';
import { teamRouter } from './routes/team.js';
import { matchesRouter } from './routes/matches.js';
import { meRouter } from './routes/me.js';
import { notificationsRouter } from './routes/notifications.js';
import { telegramRouterWith } from './routes/telegram.js';
import { whatsappRouter } from './routes/whatsapp.js';
import { twilioRouter } from './routes/twilio.js';
import { chatRouter } from './routes/chat.js';
import { scrimsRouter } from './routes/scrims.js';
import { cronRouter } from './routes/cron.js';
import { invitesRouter } from './routes/invites.js';
import { availabilityRouter } from './routes/availability.js';
import { tdmRouter } from './routes/tdm.js';
import { challengesRouter } from './routes/challenges.js';
import { aiRouter } from './routes/ai.js';
import { inboxRouter } from './routes/inbox.js';
import { opsRouter } from './routes/ops.js';
import type { QueueLike } from './scheduler/queue.js';
import { bumpOnWrite } from './lib/liveSync.js';
import { liveStreamHandler, liveStreamUrl, liveToken } from './lib/liveStream.js';
import { requireAuth } from './middleware/auth.js';

export function createApp(getQueue: () => QueueLike) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  const origins = new Set([config.clientUrl, ...config.corsOrigins]);
  app.use(cors({ origin: (o, cb) => cb(null, !o || origins.has(o)), credentials: true }));
  // Results screenshots are sent as base64 JSON, so that one route gets a bigger body limit.
  app.use('/api/matches/:id/scorecard', express.json({ limit: '8mb' }));
  app.use('/api/matches/schedule-image', express.json({ limit: '8mb' }));
  app.use(['/api/tdm/proof', '/api/tdm/pay'], express.json({ limit: '8mb' }));
  // Meta signs WhatsApp webhooks over the raw body, so keep a copy of it for that one route.
  app.use('/api/whatsapp/webhook', express.json({ limit: '1mb', verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  // API responses are per-user (auth cookie), so never let a browser or proxy cache them.
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'up' : 'down', time: new Date().toISOString() });
  });

  // Tiny keep-awake endpoint for an uptime pinger (no DB work, no body).
  app.get('/api/ping', (_req, res) => res.type('text/plain').send('pong'));

  app.get('/api/config', (_req, res) => {
    res.json({
      telegramBot: config.telegram.botUsername || null,
      telegramPlayerBot: config.telegram.playerBotUsername || null,
      pushServerReady: Boolean(config.firebase.projectId && config.firebase.privateKey),
      whatsappEnabled: config.whatsapp.enabled,
      whatsappReady: Boolean((config.whatsapp.enabled && config.whatsapp.token && config.whatsapp.phoneNumberId) || (config.twilio.accountSid && config.twilio.authToken)),
      timeZone: config.displayTimeZone,
      // Twilio WhatsApp Sandbox: players must send this message to this number (again every 3 days).
      whatsappJoin: config.twilio.accountSid && config.twilio.joinCode
        ? { number: config.twilio.from.replace(/^whatsapp:/, ''), text: config.twilio.joinCode }
        : null,
    });
  });

  // Changes here show up on teammates' screens without a refresh (see lib/liveSync.ts).
  for (const path of ['/api/team', '/api/matches', '/api/scrims', '/api/chat', '/api/invites', '/api/challenges', '/api/me', '/api/availability', '/api/tdm']) app.use(path, bumpOnWrite);

  // Instant live updates: a signed token (through the normal cookie login), then a stream straight to this API.
  app.get('/api/live/token', requireAuth, (req, res) => {
    const teamId = req.user!.teamId;
    if (!teamId) { res.json({ token: null, url: null }); return; }
    res.json({ token: liveToken(String(req.user!._id), String(teamId)), url: liveStreamUrl() });
  });
  app.get('/api/live', ah(liveStreamHandler));

  app.use('/api/auth', authRouter);
  app.use('/api/team', teamRouter);
  app.use('/api/matches', matchesRouter(getQueue));
  app.use('/api/me', meRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/inbox', inboxRouter);
  app.use('/api/telegram', telegramRouterWith(getQueue));
  // Twilio sends form posts; its routes are mounted before the Meta webhook router.
  app.use('/api/whatsapp/twilio', express.urlencoded({ extended: false, limit: '200kb' }), twilioRouter(getQueue));
  app.use('/api/whatsapp', whatsappRouter(getQueue));
  app.use('/api/chat', chatRouter);
  app.use('/api/scrims', scrimsRouter);
  app.use('/api/cron', cronRouter);
  app.use('/api/ops', opsRouter());
  app.use('/api/invites', invitesRouter);
  app.use('/api/challenges', challengesRouter);
  app.use('/api/availability', availabilityRouter);
  app.use('/api/tdm', tdmRouter);
  app.use('/api/ai', aiRouter(getQueue));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}
