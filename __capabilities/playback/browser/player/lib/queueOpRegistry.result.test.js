import { describe, it, expect, vi, afterEach } from 'vitest';
import { createPlayerQueueOpRegistry, outcomeOf, OUTCOME_WAIT_MS } from './queueOpRegistry.js';

// dispatchForResult: a command answered by what the owner returns (protocol step 7).
describe('queueOpRegistry: dispatch answered by the owner\'s result', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('says whether an owner is mounted', () => {
    const registry = createPlayerQueueOpRegistry();
    expect(registry.hasOwner()).toBe(false);
    const off = registry.register(vi.fn());
    expect(registry.hasOwner()).toBe(true);
    off();
    expect(registry.hasOwner()).toBe(false);
  });

  it('is null when no owner is mounted, and nothing is dispatched', () => {
    expect(createPlayerQueueOpRegistry().dispatchForResult({ op: 'pause', commandId: 'c' })).toBeNull();
  });

  it('hands the owner the request and answers ok for a handler that returns nothing, or a value', async () => {
    const registry = createPlayerQueueOpRegistry();
    registry.register(vi.fn(() => undefined));
    await expect(registry.dispatchForResult({ op: 'pause', commandId: 'c' })).resolves.toEqual({ ok: true });
    registry.register(vi.fn(async () => true));
    await expect(registry.dispatchForResult({ op: 'play', commandId: 'c' })).resolves.toEqual({ ok: true });
  });

  it('answers an explicit refusal with its code and words, a throw and a rejection as PLAYBACK_OWNER_ERROR', async () => {
    const registry = createPlayerQueueOpRegistry();
    registry.register(vi.fn(() => ({ ok: false, code: 'GOVERNED', error: 'locked' })));
    await expect(registry.dispatchForResult({ op: 'play' })).resolves.toEqual({ ok: false, code: 'GOVERNED', error: 'locked' });
    registry.register(vi.fn(() => { throw new Error('boom'); }));
    await expect(registry.dispatchForResult({ op: 'play' })).resolves.toMatchObject({ ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'boom' });
    registry.register(vi.fn(() => Promise.reject(new Error('NotAllowedError'))));
    await expect(registry.dispatchForResult({ op: 'play' })).resolves.toMatchObject({ ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'NotAllowedError' });
  });

  it('answers ok (slow) when the owner has not answered in time, and does not time out an owner that answers', async () => {
    vi.useFakeTimers();
    const registry = createPlayerQueueOpRegistry();
    registry.register(vi.fn(() => new Promise(() => {})));
    const pending = registry.dispatchForResult({ op: 'play' });
    await vi.advanceTimersByTimeAsync(OUTCOME_WAIT_MS + 1);
    await expect(pending).resolves.toEqual({ ok: true, slow: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('outcomeOf: only ok:false is a refusal', () => {
    expect(outcomeOf(undefined)).toEqual({ ok: true });
    expect(outcomeOf(false)).toEqual({ ok: true });
    expect(outcomeOf({ ok: false })).toEqual({ ok: false, code: 'NOT_APPLIED', error: 'The player did not apply the command' });
    expect(outcomeOf({ ok: false, reason: 'why' })).toMatchObject({ error: 'why' });
  });
});
