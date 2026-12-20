import { describe, it, expect, vi } from 'vitest';
import { EventBusMixPublisher } from './EventBusMixPublisher.mjs';

describe('EventBusMixPublisher', () => {
  it('broadcasts a change on device-mix:<id> and logs it', () => {
    const eventBus = { broadcast: vi.fn() };
    const logger = { info: vi.fn() };
    const p = new EventBusMixPublisher({ eventBus, logger });
    const view = { deviceId: 'screen-a', revision: 2 };
    const change = { deviceId: 'screen-a', channel: 'music', level: 60, muted: false, previous: { level: 55, muted: false }, origin: 'remote', revision: 2 };
    p.changed({ deviceId: 'screen-a', view, change });
    expect(eventBus.broadcast).toHaveBeenCalledWith('device-mix:screen-a', { type: 'mix-changed', mix: view, change });
    expect(logger.info).toHaveBeenCalledWith('audio-mix.changed', expect.objectContaining({ deviceId: 'screen-a', channel: 'music', level: 60, origin: 'remote', revision: 2 }));
  });

  it('logs a refusal and broadcasts nothing', () => {
    const eventBus = { broadcast: vi.fn() };
    const logger = { info: vi.fn() };
    new EventBusMixPublisher({ eventBus, logger }).refused({ deviceId: 'screen-a', channel: 'master', code: 'MIX_LOCKED', origin: 'remote' });
    expect(eventBus.broadcast).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('audio-mix.refused', { deviceId: 'screen-a', channel: 'master', code: 'MIX_LOCKED', origin: 'remote' });
  });

  it('a broadcast failure never throws into the use case', () => {
    const eventBus = { broadcast: vi.fn(() => { throw new Error('down'); }) };
    const logger = { info: vi.fn(), warn: vi.fn() };
    expect(() => new EventBusMixPublisher({ eventBus, logger }).changed({ deviceId: 'screen-a', view: {}, change: {} })).not.toThrow();
    expect(logger.warn).toHaveBeenCalled();
  });
  it('logs a content-trim change as audio-mix.content-trim.changed and broadcasts it', () => {
    const eventBus = { broadcast: vi.fn() };
    const logger = { info: vi.fn() };
    const view = { deviceId: 'screen-a', revision: 2 };
    const change = { kind: 'content-trim', channel: null, selector: 'plex:show:9', db: 0, previous: -19.1, origin: 'local-touch', revision: 2 };
    new EventBusMixPublisher({ eventBus, logger }).changed({ deviceId: 'screen-a', view, change });
    expect(logger.info).toHaveBeenCalledWith('audio-mix.content-trim.changed', { deviceId: 'screen-a', selector: 'plex:show:9', db: 0, previous: -19.1, origin: 'local-touch' });
    expect(logger.info).not.toHaveBeenCalledWith('audio-mix.changed', expect.anything());
    expect(eventBus.broadcast).toHaveBeenCalledWith('device-mix:screen-a', { type: 'mix-changed', mix: view, change });
  });
});
