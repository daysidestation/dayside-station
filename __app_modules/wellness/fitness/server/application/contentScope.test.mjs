import { describe, it, expect } from 'vitest';
import { resolveShowLibraries, isShowInScope, itemLibraryId } from './contentScope.mjs';

describe('contentScope', () => {
  it('defaults to the fitness library', () => {
    expect([...resolveShowLibraries({ plex: { library_id: 14 } })]).toEqual(['14']);
    expect([...resolveShowLibraries({})]).toEqual(['14']);
  });
  it('config list overrides the default', () => {
    const s = resolveShowLibraries({ plex: { library_id: 14 }, content_scope: { show_libraries: [14, '17'] } });
    expect([...s].sort()).toEqual(['14', '17']);
  });
  it('reads the library from metadata or top level', () => {
    expect(itemLibraryId({ metadata: { librarySectionID: 8 } })).toBe('8');
    expect(itemLibraryId({ librarySectionID: '14' })).toBe('14');
  });
  it('allows in-scope, denies out-of-scope and unknown', () => {
    const allowed = new Set(['14']);
    expect(isShowInScope({ metadata: { librarySectionID: 14 } }, allowed)).toBe(true);
    expect(isShowInScope({ metadata: { librarySectionID: 8 } }, allowed)).toBe(false);
    expect(isShowInScope({ metadata: {} }, allowed)).toBe(false);
    expect(isShowInScope(null, allowed)).toBe(false);
  });
});
