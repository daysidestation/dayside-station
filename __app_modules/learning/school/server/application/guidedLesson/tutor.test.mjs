import { expect, it, vi } from 'vitest';
import { askTutor, judge, playSegment, safeText } from './tutor.mjs';
import { authorizeAction, recordCommitted } from './interaction.mjs';

const help = { situation: 'School', facts: ['Look again.', 'Try the verb.', '비밀'], forbidden: ['비밀'], answer: 'private' };
it('uses only approved facts for typed and spoken input', async () => {
  for (const input of [{ value: 'why?' }, { audio: Buffer.from('sample') }]) {
    const ai = { transcribe: vi.fn(async () => 'why?'), chat: vi.fn(async () => '2') };
    expect((await askTutor({ ai, safety: {} }, input, help)).text).toBe('Try the verb.');
    expect(JSON.stringify(ai.chat.mock.calls)).not.toMatch(/private|비밀/);
  }
  expect(safeText('비. 밀', help.forbidden)).toBe(false);
});

it('falls back on invalid responses and outages without granting credit', async () => {
  for (const ai of [undefined, { chat: async () => '비밀' }, { chat: async () => { throw Error(); } }]) {
    expect((await askTutor({ safety: {}, ai }, { value: 'why?' }, help)).text).toBe('Look again.');
  }
  expect(await judge({}, { value: 'hello', criteria: { form: 'formal' } })).toBe('uncertain');
});

it('screens transcripts, discards rejected text, blocks subsequent capture', async () => {
  const ai = { transcribe: vi.fn(async () => 'asdfasdf'), chat: vi.fn() };
  const c = { ai, safety: {} };
  for (let i = 0; i < 2; i++) {
    expect((await askTutor(c, { audio: Buffer.from('a') }, help)).allowed).toBe(false);
  }
  expect(ai.transcribe).toHaveBeenCalledTimes(1);
  expect(ai.chat).not.toHaveBeenCalled();
  expect(JSON.stringify(c.safety)).not.toContain('asdf');
});

it('suppresses a late reply', async () => {
  const c = { safety: {}, ai: { chat: async () => {
    await authorizeAction(c, { type: 'answer', value: 'asdfasdf' });
    return '1';
  } } };
  expect((await askTutor(c, { value: 'why?' }, help)).text).toBeUndefined();
});

it('grants only current natural lines', async () => {
  const execute = vi.fn(async () => 'clip');
  const c = { safety: {}, getSpokenClip: { execute } };
  const lines = [{ lang: 'ko', text: '안녕!' }, { lang: 'ko', text: '-(으)세요' }];
  expect(await playSegment(c, lines, 0)).toBe('clip');
  for (const i of [1, 2, 'secret']) expect(await playSegment(c, lines, i)).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});

it('requires a confident decision for every configured criterion', async () => {
  const input = { value: '한글', criteria: { form: 'noun', spacing: true } };
  const answers = { form: { probability: 1 } };
  const decision = { evaluate: async () => ({ answers }) };
  expect(await judge({ decision }, input)).toBe('uncertain');
  answers.spacing = { probability: 0.99 };
  expect(await judge({ decision }, input)).toBe('pass');
});

it('discards audio already in flight when a restriction takes effect', async () => {
  const c = { safety: {}, getSpokenClip: { execute: async () => {
    await authorizeAction(c, { type: 'ask', value: 'asdfasdf' });
    return 'clip';
  } } };
  expect(await playSegment(c, [{ lang: 'en', text: 'Hello.' }], 0)).toBeNull();
});

it('does not count unsuccessful tutor requests toward a rapid progression restriction', async () => {
  let time = 0;
  const c = { safety: {}, now: () => time };
  for (let i = 0; i < 5; i++) {
    time += 30;
    expect(await askTutor(c, { value: 'why?' }, { ...help, facts: ['비밀'] }))
      .toEqual({ allowed: false, structured: true });
  }
  expect((await authorizeAction(c, { type: 'hint' })).allowed).toBe(true);
  expect(c.safety.flags).toBeUndefined();
});

it('allows natural punctuation and rejects pronunciation notation', async () => {
  const c = { safety: {}, getSpokenClip: { execute: async () => 'clip' } };
  for (const text of ['twenty-one', 'Wait…', 'Wait (a moment).'])
    expect(await playSegment(c, [{ lang: 'en', text }], 0)).toBe('clip');
  for (const text of ['-아요', '(으)세요', '가다/오다', '…할까 봐'])
    expect(await playSegment(c, [{ lang: 'ko', text }], 0)).toBeNull();
});

it('does not restrict a failed fourth request after three rapid commits', async () => {
  let time = 0;
  const c = { safety: {}, now: () => time };
  for (const type of ['hint', 'help', 'confirm']) {
    time += 30;
    recordCommitted(c, { type });
  }
  time += 30;
  expect(await askTutor(c, { value: 'why?' }, { ...help, facts: ['비밀'] }))
    .toEqual({ allowed: false, structured: true });
  expect(c.safety.flags).toBeUndefined();
  expect(c.safety.recent).toHaveLength(3);
  expect(recordCommitted(c, { type: 'hint' })).toEqual({ allowed: false });
  expect(c.safety.flags[0].reason).toBe('rapid');
});
