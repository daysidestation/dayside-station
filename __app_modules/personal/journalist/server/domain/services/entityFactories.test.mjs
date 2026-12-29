import { describe, expect, it } from 'vitest';
import { QuizAnswer } from "../entities/QuizAnswer.mjs";
import { ConversationMessage } from "../entities/ConversationMessage.mjs";
import { JournalPeriod } from "../entities/JournalPeriod.mjs";
import { createQueueFromQuestions } from "./QueueManager.mjs";

describe('journalist entity factories', () => {
  it('fromChoice carries caller-supplied identity into QuizAnswer', () => {
    const answer = QuizAnswer.fromChoice(
      { uuid: 'question-1', choices: ['A', 'B'] },
      'chat-1',
      '2026-08-28',
      1,
      '2026-08-28T12:00:00.000Z',
      'answer-1',
    );
    expect(answer.uuid).toBe('answer-1');
    expect(answer.answer).toBe(1);
  });

  it('requires identity rather than reading ambient entropy', () => {
    expect(() => QuizAnswer.fromChoice(
      { uuid: 'question-1', choices: ['A'] },
      'chat-1', '2026-08-28', 0, '2026-08-28T12:00:00.000Z',
    )).toThrow(/uuid is required/);
  });

  it('creates queue identities from the caller source', () => {
    let next = 0;
    const queue = createQueueFromQuestions(
      'chat-1', ['First?', 'Second?'], { quiz: true }, '2026-08-28T12:00:00.000Z', () => `queue-${++next}`,
    );
    expect(queue.map((item) => item.uuid)).toEqual(['queue-1', 'queue-2']);
  });

  it('groups messages by the local part of the day, with the same IDs every time (AUD07)', () => {
    const say = (messageId, timestamp, text) => ConversationMessage.createUserMessage({ messageId, chatId: 'chat-1', timestamp, senderId: 'sam', senderName: 'Sam', text });
    const messages = [
      say('1', '2026-08-28T15:30:00.000Z', 'Up early'), // 08:30 in Los Angeles
      say('2', '2026-08-28 09:10:00', 'Walked'), // no offset: already local
      say('3', '2026-08-29T03:00:00.000Z', 'Dinner'), // 20:00
      ConversationMessage.createBotMessage({ messageId: '4', chatId: 'chat-1', timestamp: '2026-08-29T03:01:00.000Z', text: 'Noted' }),
    ];
    const group = (timezone) => JournalPeriod.fromMessages(messages, '2026-08-28', { timezone }).map((p) => [p.uuid, p.text]);
    expect(group('America/Los_Angeles')).toEqual([
      ['chat-1:2026-08-28:morning', 'Up early\n\nWalked'],
      ['chat-1:2026-08-28:evening', 'Dinner'],
    ]);
    expect(group('America/Los_Angeles')).toEqual(group('America/Los_Angeles'));
    expect(group('UTC')[0][0]).toBe('chat-1:2026-08-28:afternoon');
    expect(() => JournalPeriod.fromMessages(messages, '2026-08-28')).toThrow('timezone is required');
  });

  it('requires an identity source for a nonempty queue', () => {
    expect(() => createQueueFromQuestions(
      'chat-1', ['Question?'], {}, '2026-08-28T12:00:00.000Z',
    )).toThrow(/newId required/);
  });
});
