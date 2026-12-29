import { describe, expect, it } from 'vitest';
import { createCatalogSources, registerRemoteCatalogSources } from './installation.mjs';

const httpClient = { get: async () => ({ data: {} }), post: async () => ({ data: {} }) };
const config = {
  listDataPath: '/tmp/empty-remote-catalog-test',
  dataPath: '/tmp/empty-remote-catalog-test',
  komga: { host: 'http://komga.test', apiKey: 'test-key' },
  audiobookshelf: { host: 'http://abs.test', token: 'test-token' },
};

describe('remote catalog sources', () => {
  it('registers the magazine and book sources when both are configured, with or without a logger', () => {
    for (const options of [undefined, { logger: null }, { logger: { warn() {}, info() {}, child() { return this; } } }]) {
      const { registry } = createCatalogSources(config, { httpClient });
      registerRemoteCatalogSources(registry, config, httpClient, options);
      expect(registry.get('komga')).toBeTruthy();
      expect(registry.get('abs')).toBeTruthy();
    }
  });
});
