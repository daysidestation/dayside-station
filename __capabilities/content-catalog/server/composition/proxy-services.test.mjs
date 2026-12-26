import { describe, expect, it, vi } from 'vitest';
import { createCatalogProxyServices } from './proxy-services.mjs';

const logger = { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() };

describe('createCatalogProxyServices', () => {
  it('composes the page rendition service over the Komga proxy adapter', async () => {
    const getAdapter = vi.fn(() => null);
    const services = createCatalogProxyServices({
      logger, mediaBasePath: null, registry: { get: () => null, resolve: () => null }, proxyService: { getAdapter }, configService: null, retroarchProxy: null,
    });
    expect(getAdapter).toHaveBeenCalledWith('komga');
    // No Komga adapter here, so the composed source answers before any request is made.
    expect(await services.pageRenditionService.get({ id: 'book-1', page: '1', width: '900' })).toEqual({ kind: 'unconfigured' });
    expect(await services.pageRenditionService.get({ id: 'book-1', page: '0' })).toEqual({ kind: 'invalid' });
  });
});
