import {describe,it,expect} from 'vitest';
import {createCatalogSources} from './installation.mjs';

describe('catalog composition with saved query data', () => {
  it('starts with a list data path and registers its query source', () => {
    const {registry,savedQueryService} = createCatalogSources({listDataPath:'/tmp/empty-catalog-composition-test'});
    expect(registry.get('query')).toBeTruthy();
    expect(savedQueryService).toBeTruthy();
  });
});
