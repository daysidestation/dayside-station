import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SendIntakeCommand } from "../../../__app_modules/media/media-library/server/application/intake/usecases/SendIntakeCommand.mjs";
import { OpenIntakeStream } from "../../../__app_modules/media/media-library/server/application/intake/usecases/OpenIntakeStream.mjs";
import { FakeAudioIntakeGateway } from "../../../__app_modules/media/media-library/server/application/intake/test/FakeAudioIntakeGateway.mjs";
import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';

const pixel = { id: 'pixel', name: 'Pixel', connected: true, observation: null };

describe('SendIntakeCommand', () => {
  let gateway;
  beforeEach(() => {
    gateway = new FakeAudioIntakeGateway();
    gateway.setSources([pixel]);
  });

  it('requires a gateway', () => {
    expect(() => new SendIntakeCommand({})).toThrow(/gateway required/);
  });

  it('sends the command and refreshes', async () => {
    const refresh = vi.fn(async () => true);
    const out = await new SendIntakeCommand({ gateway, refresh }).execute('pixel', 'pause');
    expect(out).toEqual({ ok: true });
    expect(gateway.sends).toEqual([{ id: 'pixel', command: 'pause' }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('works without a refresh', async () => {
    expect(await new SendIntakeCommand({ gateway }).execute('pixel', 'next')).toEqual({ ok: true });
  });

  it('a bad command never reaches the gateway', async () => {
    const refresh = vi.fn();
    await expect(new SendIntakeCommand({ gateway, refresh }).execute('pixel', 'rewind'))
      .rejects.toBeInstanceOf(ValidationError);
    expect(gateway.sends).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('an unknown source is EntityNotFoundError', async () => {
    await expect(new SendIntakeCommand({ gateway }).execute('ipad', 'play'))
      .rejects.toBeInstanceOf(EntityNotFoundError);
    expect(gateway.sends).toEqual([]);
  });

  it('a refused command rejects without a refresh', async () => {
    const refresh = vi.fn();
    gateway.setSendError(new Error('refused'));
    await expect(new SendIntakeCommand({ gateway, refresh }).execute('pixel', 'play')).rejects.toThrow('refused');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a failed refresh is swallowed', async () => {
    const refresh = vi.fn(async () => { throw new Error('hub down'); });
    const logger = { debug: vi.fn() };
    const out = await new SendIntakeCommand({ gateway, refresh, logger }).execute('pixel', 'play');
    expect(out).toEqual({ ok: true });
    expect(logger.debug).toHaveBeenCalledWith('intake.command.refresh_failed', expect.objectContaining({ sourceId: 'pixel' }));
  });
});

describe('OpenIntakeStream', () => {
  let gateway;
  beforeEach(() => {
    gateway = new FakeAudioIntakeGateway();
    gateway.setSources([pixel]);
  });

  it('requires a gateway', () => {
    expect(() => new OpenIntakeStream({})).toThrow(/gateway required/);
  });

  it('opens the source stream with the signal', async () => {
    const stream = { fake: 'readable' };
    gateway.setStream({ stream, contentType: 'audio/mpeg' });
    const { signal } = new AbortController();
    const out = await new OpenIntakeStream({ gateway }).execute('pixel', { signal });
    expect(out).toEqual({ stream, contentType: 'audio/mpeg' });
    expect(gateway.streamCalls).toEqual([{ id: 'pixel', signal }]);
  });

  it('an unknown source is EntityNotFoundError', async () => {
    await expect(new OpenIntakeStream({ gateway }).execute('ipad', {}))
      .rejects.toBeInstanceOf(EntityNotFoundError);
    expect(gateway.streamCalls).toEqual([]);
  });
});
