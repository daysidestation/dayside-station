import { describe, expect, it, vi } from 'vitest';
import { RegistryContentCatalogGateway } from '../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { createPagedDocumentPolicy } from './pagedDocument.mjs';

describe('createPagedDocumentPolicy', () => {
  it('knows a document by its source and reads nothing', () => {
    const getPageManifest = vi.fn(); const getItem = vi.fn();
    const adapters = { komga: { source: 'komga', getPageManifest, getItem }, plex: { source: 'plex', getItem } };
    const registry = {
      get: (name) => adapters[name],
      resolve: (id) => { const [source, localId] = id.split(':'); return adapters[source] ? { adapter: adapters[source], localId } : null; },
    };
    const isPaged = createPagedDocumentPolicy(new RegistryContentCatalogGateway({ registry }));
    expect(['komga:book', 'plex:1', 'nowhere:1'].map(isPaged)).toEqual([true, false, false]);
    expect(getPageManifest).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
  });

  it('answers no without a catalog', () => {
    expect(createPagedDocumentPolicy(null)('komga:book')).toBe(false);
  });
});
