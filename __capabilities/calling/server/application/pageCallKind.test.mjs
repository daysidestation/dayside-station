import { describe, expect, it, vi } from 'vitest';
import { pageCallKind } from './pageCallKind.mjs';

describe('pageCallKind', () => {
  const call = over => ({ deviceId: 'tablet', callId: 'c1', detail: { name: 'Teacher', answer: 'drop-in' }, over: () => false, ...over });
  it('keeps telling the page until it answers, and survives a screen that will not light', async () => {
    const announce = vi.fn(); let joined = false;
    const kind = pageCallKind({ type: 'lesson-call', announce, wakeScreen: async () => { throw new Error('dark'); }, wait: async () => { joined = announce.mock.calls.length === 3; } });
    expect(await kind.ring(call({ answered: () => joined }))).toEqual({ ok: true });
    expect(announce).toHaveBeenCalledTimes(3);
    expect(announce).toHaveBeenCalledWith('tablet', { type: 'lesson-call', callId: 'c1', name: 'Teacher', answer: 'drop-in' });
  });
  it('gives up when nobody answers, and stops when the caller leaves', async () => {
    const kind = pageCallKind({ type: 'x', announce: vi.fn(), wakeScreen: vi.fn(), wait: async () => {} });
    expect(await kind.ring(call({ answered: () => false }))).toEqual({ ok: false, error: 'no_answer' });
    expect(await kind.ring(call({ answered: () => false, over: () => true }))).toEqual({ ok: false, error: 'ended' });
  });
  it('asks an open page for a moment only, and does not light the screen for it', async () => {
    const announce = vi.fn(), wakeScreen = vi.fn(); let waited = 0;
    const kind = pageCallKind({ type: 'x', announce, wakeScreen, wait: async ms => { waited += ms; } });
    expect(await kind.ring(call({ answered: () => false, within: 1_500 }))).toEqual({ ok: false, error: 'no_answer' });
    expect(waited).toBe(1_500);
    expect(announce).toHaveBeenCalled();
    expect(wakeScreen).not.toHaveBeenCalled();
  });
});
