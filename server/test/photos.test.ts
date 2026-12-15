import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { askPhotoKind, photoAction, photoText, _pendingForTests } from '../src/lib/botPhotos.js';
import { withoutWhatsApp } from '../src/routes/notifications.js';
import { Squad } from '../src/models/index.js';
import { currentBot, withBot } from '../src/notifications/telegram.js';
import { FakeQueue } from './fakes.js';

const captain = { _id: new Types.ObjectId(), role: 'captain', teamId: new Types.ObjectId() };

describe('photo: schedule or results', () => {
  it('asks what the photo is, with short button data', () => {
    const s = askPhotoKind(captain, 'chat1', async () => 'data:image/jpeg;base64,xx');
    expect(s.text).toContain('What is this photo?');
    const data = s.buttons.flat().map((b) => b.data!);
    expect(data).toHaveLength(3);
    for (const d of data) expect(d).toMatch(/^ph:[a-f0-9]{8}:[srx]$/);
  });

  it('"Schedule" hands the photo to the schedule steps; others cannot tap', async () => {
    const s = askPhotoKind(captain, 'chat2', async () => 'img');
    const key = s.buttons[0][0].data!.split(':')[1];
    const other = { _id: new Types.ObjectId(), role: 'captain', teamId: captain.teamId };
    expect(await photoAction(new FakeQueue(), other, key, 's')).toMatchObject({ kind: 'toast' });
    const out = await photoAction(new FakeQueue(), captain, key, 's');
    expect(out.kind).toBe('schedule');
    expect(await photoAction(new FakeQueue(), captain, key, 's')).toMatchObject({ kind: 'toast', toast: expect.stringContaining('expired') });
  });

  it('a typed position only counts while one is awaited, and must be a number', () => {
    const s = askPhotoKind(captain, 'chat3', async () => 'img');
    const key = s.buttons[0][0].data!.split(':')[1];
    expect(photoText(new FakeQueue(), captain, 'chat3', '7')).toBeNull();
    Object.assign(_pendingForTests.get(key)!, { matchId: String(new Types.ObjectId()), awaitingPosition: true });
    expect(photoText(new FakeQueue(), captain, 'chat3', 'second')).toMatchObject({ kind: 'toast' });
    expect(photoText(new FakeQueue(), captain, 'chat3', '#3')).toMatchObject({ kind: 'save' });
  });
});

describe('delivery log with WhatsApp off', () => {
  it('drops WhatsApp from rows and hides WhatsApp-only rows', () => {
    const rows = [
      { id: 'a', channel: 'whatsapp', alsoVia: ['fcm', 'telegram'] },
      { id: 'b', channel: 'whatsapp', alsoVia: [] },
      { id: 'c', channel: 'telegram', alsoVia: [] },
    ];
    expect(withoutWhatsApp(rows)).toEqual([
      { id: 'a', channel: 'fcm', alsoVia: ['telegram'] },
      { id: 'c', channel: 'telegram', alsoVia: [] },
    ]);
  });
});

describe('squad size', () => {
  const ids = (n: number) => Array.from({ length: n }, () => new Types.ObjectId());
  it('allows 1 to 4 players', () => {
    for (const n of [1, 2, 3, 4]) expect(new Squad({ matchId: new Types.ObjectId(), selectedIds: ids(n) }).validateSync()).toBeUndefined();
    expect(new Squad({ matchId: new Types.ObjectId(), selectedIds: ids(0) }).validateSync()).toBeDefined();
    expect(new Squad({ matchId: new Types.ObjectId(), selectedIds: ids(5) }).validateSync()).toBeDefined();
  });
});

describe('player bot', () => {
  it('is only used when its token is set', async () => {
    expect(currentBot()).toBe('main');
    // No TELEGRAM_PLAYER_BOT_TOKEN in tests: still the main bot inside withBot.
    expect(await withBot('player', async () => currentBot())).toBe('main');
  });
});
