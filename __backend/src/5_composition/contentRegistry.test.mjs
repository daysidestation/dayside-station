import { describe, expect, it } from 'vitest';
import { createContentRegistry } from './contentRegistry.mjs';

const httpClient = { get: async () => ({ data: {} }), post: async () => ({ data: {} }) };
const root = '/tmp/empty-content-registry-test';

/** The server builds this on every start. A source that fails here keeps the whole station down. */
describe('content registry', () => {
  it('starts with every remote service configured', () => {
    const { registry } = createContentRegistry({
      listDataPath: root, dataPath: root, mediaBasePath: root,
      plex: { host: 'http://plex.test', token: 'test-token' },
      immich: { host: 'http://immich.test', apiKey: 'test-key' },
      immichInstances: [{ name: 'familyphotos', host: 'http://photos.test', apiKey: 'test-key' }],
      audiobookshelf: { host: 'http://abs.test', token: 'test-token' },
      komga: { host: 'http://komga.test', apiKey: 'test-key' },
    }, { httpClient, logger: { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } } });
    for (const source of ['plex', 'immich', 'familyphotos', 'abs', 'komga']) expect(registry.get(source), source).toBeTruthy();
  });
});
