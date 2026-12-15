import { describe, it, expect, vi } from 'vitest';
import { AnswerCarReply, speakable } from './AnswerCarReply.mjs';

const actor = { deviceId: 'phone', userId: 'kim', keyId: 'k1', biometric: false };
const satellite = { id: 'car' };

function setup({ agent = async () => ({ content: 'The garage door is closing now.' }), sat = satellite, recall = () => null } = {}) {
  const sent = [];
  const runAgent = vi.fn(agent);
  const handler = new AnswerCarReply({
    runAgent,
    findSatellite: async (id) => (id === 'car' ? sat : null),
    sendNotification: async (intent) => { sent.push(intent); return [{ delivered: true }]; },
    recallMessage: recall,
    clock: { nowMs: () => 1000 },
  });
  return { handler, runAgent, sent };
}

describe('AnswerCarReply', () => {
  it('claims only the car reply action', () => {
    const { handler } = setup();
    expect(handler.matches('CAR_REPLY')).toBe(true);
    expect(handler.matches('DONOW_APPROVE_1')).toBe(false);
  });

  it('runs the agent as the car satellite with the message answered, and speaks its answer to that phone', async () => {
    const { handler, runAgent, sent } = setup({ recall: (id) => (id === 'n1' ? 'The garage door has been open for twenty minutes.' : null) });
    expect(await handler.handle({ notificationId: 'n1', actionId: 'CAR_REPLY', reply: 'close it', actor })).toEqual({ ok: true });
    const [messages, context] = runAgent.mock.calls[0];
    expect(messages.map((m) => m.role)).toEqual(['system', 'assistant', 'user']);
    expect(messages[1].content).toBe('The garage door has been open for twenty minutes.');
    expect(messages[2].content).toBe('close it');
    expect(context).toEqual({ satellite, conversationId: 'car:phone', channel: 'car' });
    expect(sent[0]).toMatchObject({
      title: 'Dayside Station', body: 'The garage door is closing now.',
      recipient: { username: 'kim', deviceId: 'phone' },
      car: { mode: 'speak', spoken: 'The garage door is closing now.' },
      presentation: { tag: 'car:daylight' },
    });
  });

  it('refuses a press without a proven device, or without words', async () => {
    const { handler, runAgent } = setup();
    expect(await handler.handle({ notificationId: 'n1', actionId: 'CAR_REPLY', reply: 'hi' })).toEqual({ ok: false, code: 'ACTOR_REQUIRED' });
    expect(await handler.handle({ notificationId: 'n1', actionId: 'CAR_REPLY', reply: '  ', actor })).toEqual({ ok: false, code: 'REPLY_INVALID' });
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('says so in the car when no car satellite is configured, or the agent fails', async () => {
    const none = setup({ sat: null });
    expect(await none.handler.handle({ notificationId: 'n1', actionId: 'CAR_REPLY', reply: 'hi', actor })).toEqual({ ok: false, code: 'CAR_SATELLITE_MISSING' });
    expect(none.sent[0].car.spoken).toMatch(/not set up/);
    const broken = setup({ agent: async () => { throw new Error('timeout'); } });
    expect(await broken.handler.handle({ notificationId: 'n1', actionId: 'CAR_REPLY', reply: 'hi', actor })).toEqual({ ok: false, code: 'AGENT_FAILED' });
    expect(broken.sent[0].car.spoken).toMatch(/could not reach home/);
  });
});

describe('speakable', () => {
  it('drops links, markup and emoji, and cuts at a sentence', () => {
    expect(speakable('**Done!** See https://x.example 🎉')).toBe('Done! See');
    const long = `${'The heat is on. '.repeat(20)}`;
    const out = speakable(long);
    expect(out.length).toBeLessThanOrEqual(240);
    expect(out.endsWith('.')).toBe(true);
  });
});
