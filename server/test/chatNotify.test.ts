import { describe, expect, it } from 'vitest';
import { chatNote } from '../src/lib/chatNotify.js';

describe('chat notification', () => {
  it('is the sender as title and the message as text', () => {
    expect(chatNote('t1', 'RARE丨BITTU', 'scrims at 10?')).toEqual({ title: 'RARE丨BITTU', body: 'scrims at 10?', url: '/?chat=1', tag: 'chat-t1' });
  });
  it('keeps it to one short line', () => {
    const n = chatNote('t1', 'A', `line one\n\nline   two ${'x'.repeat(300)}`);
    expect(n.body.startsWith('line one line two x')).toBe(true);
    expect(n.body.length).toBe(178);
    expect(n.body.endsWith('…')).toBe(true);
  });
  it('falls back to "Teammate" without a name', () => expect(chatNote('t', '', 'hi').title).toBe('Teammate'));
});
