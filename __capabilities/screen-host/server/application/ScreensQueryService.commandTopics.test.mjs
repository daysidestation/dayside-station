import { describe, it, expect } from 'vitest';
import { ScreensQueryService } from './ScreensQueryService.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const repo = (screens) => ({
  listScreenDocuments: async () => ({ entries: [], unreadable: 0, directoryMissing: false }),
  findScreenById: async (id) => (id in screens ? screens[id] : null),
});
const screenDoc = (device) => ({ screen: 'x', websocket: { commands: true, guardrails: { device } }, layout: { widget: 'clock' } });

describe('a screen names the topic its device is configured to hear', () => {
  const topics = { 'device-with-topic': 'screen-topic-x' };
  const commandTopicFor = (id) => topics[id] ?? null;

  it('adds websocket.commandTopics when the device has its own content_control topic', async () => {
    const service = new ScreensQueryService({ screensRepository: repo({ a: screenDoc('device-with-topic') }), logger, commandTopicFor });
    const { screen } = await service.getScreen('a');
    expect(screen.websocket.commandTopics).toEqual(['screen-topic-x']);
    expect(screen.websocket.guardrails.device).toBe('device-with-topic');
  });

  it('adds nothing for a device without one, or with no device, or with no resolver', async () => {
    const plain = new ScreensQueryService({ screensRepository: repo({ a: screenDoc('other'), b: { screen: 'b' } }), logger, commandTopicFor });
    expect((await plain.getScreen('a')).screen.websocket.commandTopics).toBeUndefined();
    expect((await plain.getScreen('b')).screen.websocket).toBeUndefined();
    const none = new ScreensQueryService({ screensRepository: repo({ a: screenDoc('device-with-topic') }), logger });
    expect((await none.getScreen('a')).screen.websocket.commandTopics).toBeUndefined();
  });

  it('does not change the stored document', async () => {
    const stored = screenDoc('device-with-topic');
    await new ScreensQueryService({ screensRepository: repo({ a: stored }), logger, commandTopicFor }).getScreen('a');
    expect(stored.websocket.commandTopics).toBeUndefined();
  });

  it('survives a resolver that throws', async () => {
    const service = new ScreensQueryService({ screensRepository: repo({ a: screenDoc('device-with-topic') }), logger, commandTopicFor: () => { throw new Error('x'); } });
    expect((await service.getScreen('a')).outcome).toBe('found');
  });
});
