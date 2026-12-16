import { describe, it, expect } from 'vitest';
import { LIST_ROUTE, listRoute } from './list-route.mjs';

describe('listRoute', () => {
  it('splits a content id at its first colon only, under the list route', () => {
    expect(LIST_ROUTE).toBe('/api/v1/list');
    expect(listRoute('plex:42')).toBe('/api/v1/list/plex/42');
    expect(listRoute('source-a:folder/child')).toBe('/api/v1/list/source-a/folder/child');
    expect(listRoute('source-a:local:with:colons')).toBe('/api/v1/list/source-a/local:with:colons');
    expect(listRoute('source-a:')).toBe('/api/v1/list/source-a/');
  });

  it('passes an id with no colon through as a path', () => {
    expect(listRoute('watchlist')).toBe('/api/v1/list/watchlist');
  });
});
