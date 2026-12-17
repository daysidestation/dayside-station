import { describe, it, expect, beforeEach, vi } from 'vitest';
import { handleMixConfig, registerMixController } from './mixCommandHandler.js';

describe('handleMixConfig', () => {
  let apply;
  let release;
  beforeEach(() => {
    apply = vi.fn(async (value) => ({ ok: true, appliedAs: { channel: value.channel, level: value.level ?? 50, muted: false, revision: 1 } }));
    release = registerMixController({ apply });
  });

  it('legacy volume maps to master with origin remote', async () => {
    const ack = await handleMixConfig({ setting: 'volume', value: 42 });
    expect(apply).toHaveBeenCalledWith({ channel: 'master', level: 40 }, 'remote', {});
    expect(ack).toEqual({ ok: true, appliedAs: { channel: 'master', level: 40, muted: false, revision: 1 } });
  });

  it('an invalid legacy volume is INVALID_VALUE', async () => {
    expect(await handleMixConfig({ setting: 'volume', value: 'loud' })).toMatchObject({ ok: false, code: 'INVALID_VALUE' });
    expect(await handleMixConfig({ setting: 'volume', value: 140 })).toMatchObject({ ok: false, code: 'INVALID_VALUE' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('a mix value with nothing to do is INVALID_VALUE with an error', async () => {
    const ack = await handleMixConfig({ setting: 'mix', value: { channel: 'music' } });
    expect(ack.ok).toBe(false);
    expect(ack.code).toBe('INVALID_VALUE');
    expect(typeof ack.error).toBe('string');
    expect(apply).not.toHaveBeenCalled();
  });

  it('passes the provider refusal through, with plain words', async () => {
    apply.mockResolvedValueOnce({ ok: false, code: 'UNKNOWN_CHANNEL' });
    const ack = await handleMixConfig({ setting: 'mix', value: { channel: 'speaker', level: 10 } });
    expect(apply).toHaveBeenCalledWith({ channel: 'speaker', level: 10 }, 'remote', {});
    expect(ack).toMatchObject({ ok: false, code: 'UNKNOWN_CHANNEL' });
    expect(ack.error).toMatch(/channel/i);
  });

  it('only mix fields reach the provider', async () => {
    await handleMixConfig({ setting: 'mix', value: { channel: 'music', step: 1, commandId: 'c1' } });
    expect(apply).toHaveBeenCalledWith({ channel: 'music', step: 1 }, 'remote', {});
  });

  it("the envelope's commandId is forwarded so the server can dedupe a phone retry", async () => {
    await handleMixConfig({ setting: 'mix', value: { channel: 'music', step: 1 }, commandId: 'cmd-7' });
    expect(apply).toHaveBeenCalledWith({ channel: 'music', step: 1 }, 'remote', { commandId: 'cmd-7' });
  });

  it('another setting is UNSUPPORTED', async () => {
    expect(await handleMixConfig({ setting: 'shader', value: 'dark' })).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });

  it('nothing mounted is UNSUPPORTED', async () => {
    release();
    expect(await handleMixConfig({ setting: 'mix', value: { channel: 'music', step: 1 } })).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
  });

  it('a stale release does not unregister a newer controller', async () => {
    const newer = { apply: vi.fn(async () => ({ ok: true, appliedAs: {} })) };
    registerMixController(newer);
    release();
    await handleMixConfig({ setting: 'volume', value: 10 });
    expect(newer.apply).toHaveBeenCalled();
  });
});
