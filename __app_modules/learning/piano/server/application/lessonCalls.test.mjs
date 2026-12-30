import { describe, expect, it, vi } from 'vitest';
import { lessonCallKind, lessonCallPianos } from './lessonCalls.mjs';

describe('lessonCallPianos', () => {
  it('asks before opening a microphone unless the piano says otherwise', () => {
    expect(lessonCallPianos({ screensaver: { deviceId: 'tablet' } })).toEqual([{ deviceId: 'tablet', label: null, answer: 'ask' }]);
    expect(lessonCallPianos({ lessonCalls: 'drop-in', pianos: {
      den: { label: 'Den', screensaver: { deviceId: 'den' } }, hall: { screensaver: { deviceId: 'hall' }, lessonCalls: 'off' },
      attic: { lessonCalls: 'always', screensaver: { deviceId: 'attic' } },
    } }).map(row => [row.deviceId, row.answer])).toEqual([['den', 'drop-in'], ['hall', 'off'], ['attic', 'off']]);
  });
  it('offers no piano without a tablet', () => { expect(lessonCallPianos({})).toEqual([]); expect(lessonCallPianos(null)).toEqual([]); });
});

describe('lessonCallKind', () => {
  const call = over => ({ deviceId: 'tablet', callId: 'c1', detail: { name: 'Teacher', answer: 'drop-in' }, over: () => false, ...over });
  it('keeps telling the piano until it answers, and survives a screen that will not light', async () => {
    const announce = vi.fn(); let joined = false;
    const kind = lessonCallKind({ announce, wakeScreen: async () => { throw new Error('dark'); }, wait: async () => { joined = announce.mock.calls.length === 3; } });
    expect(await kind.ring(call({ answered: () => joined }))).toEqual({ ok: true });
    expect(announce).toHaveBeenCalledTimes(3);
    expect(announce).toHaveBeenCalledWith('tablet', { type: 'lesson-call', callId: 'c1', name: 'Teacher', answer: 'drop-in' });
  });
  it('gives up when nobody answers, and stops when the caller leaves', async () => {
    const kind = lessonCallKind({ announce: vi.fn(), wakeScreen: vi.fn(), wait: async () => {} });
    expect(await kind.ring(call({ answered: () => false }))).toEqual({ ok: false, error: 'no_answer' });
    expect(await kind.ring(call({ answered: () => false, over: () => true }))).toEqual({ ok: false, error: 'ended' });
  });
});
