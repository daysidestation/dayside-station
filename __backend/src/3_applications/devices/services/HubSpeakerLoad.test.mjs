import { describe, expect, it, vi } from 'vitest';
import { HubSpeakerLoad, speakerHandoffRequest } from './HubSpeakerLoad.mjs';

const DEVICE = { type: 'speaker' };
const DEVICE_ID = 'speaker-test';

const CAST_QUERY = {
  queue: 'plex:617243', startItem: 'plex:617794', startSeconds: '7.3', clearRest: 'true', moveId: 'm1',
};

function setup(supports = {}) {
  const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports };
  const logger = { info: vi.fn(), warn: vi.fn() };
  const load = new HubSpeakerLoad({ sendHubCommand, clock: { now: () => 1000 }, logger });
  const run = (query) => load.load(DEVICE_ID, query, {
    device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn(),
  });
  const startLog = () => logger.info.mock.calls.find(([name]) => name === 'wake-and-load.hub-speaker.start')?.[1];
  return { sendHubCommand, run, startLog };
}

describe('HubSpeakerLoad honors the cast intent', () => {
  it('starts at the chosen item and offset when the hub supports start', async () => {
    const { sendHubCommand, run, startLog } = setup({ start: true });
    const result = await run(CAST_QUERY);
    expect(result.ok).toBe(true);
    expect(sendHubCommand.execute).toHaveBeenCalledWith(expect.objectContaining({
      action: 'play', target: 'test', contentId: 'plex:617243', start: 'plex:617794', startSeconds: 7.3,
    }));
    expect(startLog()).toMatchObject({ start: 'plex:617794', startSeconds: 7.3, repeat: null });
  });

  it('sends neither start nor startSeconds when the hub does not support start', async () => {
    const { sendHubCommand, run } = setup({});
    await run(CAST_QUERY);
    const sent = sendHubCommand.execute.mock.calls[0][0];
    expect(sent).not.toHaveProperty('start');
    expect(sent).not.toHaveProperty('startSeconds');
  });

  it('sends repeat only when the hub supports repeat', async () => {
    const query = { ...CAST_QUERY, repeat: 'one' };
    const without = setup({ start: true });
    await without.run(query);
    expect(without.sendHubCommand.execute.mock.calls[0][0]).not.toHaveProperty('repeat');

    const withRepeat = setup({ start: true, repeat: true });
    await withRepeat.run(query);
    expect(withRepeat.sendHubCommand.execute.mock.calls[0][0]).toMatchObject({ repeat: 'one' });
    expect(withRepeat.startLog()).toMatchObject({ repeat: 'one' });
  });

  it('drops a start item the hub cannot play', async () => {
    const { sendHubCommand, run } = setup({ start: true });
    await run({ queue: 'plex:617243', startItem: 'file:abc' });
    expect(sendHubCommand.execute.mock.calls[0][0]).not.toHaveProperty('start');
  });

  it('keeps shuffle as asked', async () => {
    const { sendHubCommand, run } = setup({ start: true });
    await run({ queue: 'plex:617243', shuffle: '1' });
    expect(sendHubCommand.execute.mock.calls[0][0]).toMatchObject({ shuffle: true });
  });
});

describe('A move onto a speaker carries repeat and the spot', () => {
  // The session snapshot a hand-off sends (useHandOff/screenMove adopt load).
  const session = (config = {}, position = 42.5) => ({
    state: 'playing', position,
    currentItem: { contentId: 'plex:617794', containerContentId: 'plex:617243' },
    queue: { currentIndex: 1, items: [
      { contentId: 'plex:617793', containerContentId: 'plex:617243' },
      { contentId: 'plex:617794', containerContentId: 'plex:617243' },
    ] },
    config: { shuffle: false, repeat: 'off', ...config },
  });

  it('reads repeat, the current item and its offset from the session', () => {
    expect(speakerHandoffRequest(session({ repeat: 'one' }))).toEqual({
      contentId: 'plex:617243', kind: 'handoff', start: 'plex:617794', startSeconds: 42.5, repeat: 'one',
    });
  });

  it('sends them to a hub that supports start and repeat', async () => {
    const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports: { start: true, repeat: true } };
    const load = new HubSpeakerLoad({ sendHubCommand, clock: { now: () => 1000 }, logger: { info: vi.fn(), warn: vi.fn() } });
    const result = await load.load(DEVICE_ID, {}, {
      device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn(), adoptSnapshot: session({ repeat: 'all' }),
    });
    expect(result.ok).toBe(true);
    expect(sendHubCommand.execute).toHaveBeenCalledWith(expect.objectContaining({
      contentId: 'plex:617243', start: 'plex:617794', startSeconds: 42.5, repeat: 'all',
    }));
  });

  it('leaves out an unknown repeat mode and a spot that is not a number', () => {
    const request = speakerHandoffRequest(session({ repeat: 'sometimes' }, null));
    expect(request).not.toHaveProperty('repeat');
    expect(request).not.toHaveProperty('startSeconds');
  });
});

describe('HubSpeakerLoad refusals', () => {
  it.each([
    ['nothing-to-play', {}],
    ['no-queue', { queue: 'plex:617243', op: 'add' }],
    ['unsupported-source', { queue: 'file:abc' }],
  ])('refuses %s', async (refusal, query) => {
    const { sendHubCommand, run } = setup({ start: true });
    const result = await run(query);
    expect(result.ok).toBe(false);
    expect(result.refusal).toBe(refusal);
    expect(sendHubCommand.execute).not.toHaveBeenCalled();
  });
});
