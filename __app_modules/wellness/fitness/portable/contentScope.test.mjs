import { describe, it, expect } from 'vitest';
import { resolveShowLibraries, resolveMenuLibraries, filterMenuItems, isShowInScope, itemLibraryId } from './contentScope.mjs';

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

describe('content from another source than Plex', () => {
  const config = { content_source: 'files', content: { library: 'video/workouts' }, plex: { library_id: 14 } };
  it('defaults both scopes to the configured library', () => {
    expect([...resolveShowLibraries(config)]).toEqual(['video/workouts']);
    expect([...resolveMenuLibraries(config)]).toEqual(['video/workouts']);
  });
  it('allows nothing when no library is configured', () => {
    expect(resolveShowLibraries({ content_source: 'files' }).size).toBe(0);
    expect(resolveMenuLibraries({ content_source: 'files' }).size).toBe(0);
  });
  it('reads the source-neutral library id, and a Plex section id still decides for Plex items', () => {
    expect(itemLibraryId({ metadata: { contentLibraryId: 'video/workouts' } })).toBe('video/workouts');
    expect(itemLibraryId({ metadata: { librarySectionID: 8, contentLibraryId: '14' } })).toBe('8');
  });
});

describe('menu scope', () => {
  it('defaults to the fitness library, independent of show_libraries', () => {
    expect([...resolveMenuLibraries({ plex: { library_id: 14 }, content_scope: { show_libraries: [14, 17] } })]).toEqual(['14']);
    expect([...resolveMenuLibraries({})]).toEqual(['14']);
  });
  it('turns off with off, false or an empty list', () => {
    for (const menus of ['off', false, []]) expect(resolveMenuLibraries({ content_scope: { menus } }).size).toBe(0);
  });
  it('takes a list of libraries', () => {
    expect([...resolveMenuLibraries({ content_scope: { menus: [14, 8] } })]).toEqual(['14', '8']);
  });
  it('keeps allowed items and counts the dropped', () => {
    const allowed = new Set(['14']);
    const { kept, dropped } = filterMenuItems([{ librarySectionID: 14 }, { librarySectionID: 8 }, {}], allowed);
    expect(kept).toHaveLength(1);
    expect(dropped).toBe(2);
  });
});
