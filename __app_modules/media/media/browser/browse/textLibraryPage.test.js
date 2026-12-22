import { describe, expect, it } from 'vitest';
import { TextCollectionAdapter } from '../../../../../__capabilities/content-catalog/server/adapters/providers/text/TextCollectionAdapter.mjs';
import { textLibraryPageOf } from './textLibraryPage.js';

describe('textLibraryPageOf', () => {
  const library = new TextCollectionAdapter({ registry: { get: () => null } });
  it.each([
    ['readalong:poetry/hearth/02', 'text:poem/hearth'],
    ['readalong:poetry/night-watch/a-long-name', 'text:poem/night-watch'],
    ['talk:conf/ab202410/11', 'text:talk/conf/ab202410'],
    // No collection, a level of its own, or another kind.
    ['readalong:poetry/02', null],
    ['readalong:poetry/../02', null],
    ['talk:conf/ab202410', null],
    ['talk:conf', null],
    ['text:poem/hearth', null],
    ['singalong:hymn/12', null],
    ['plex:12', null],
    ['', null],
    [undefined, null],
  ])('%s → %s, as the server\'s library says', async (id, page) => {
    expect(textLibraryPageOf(id)).toBe(page);
    expect(await library.containerOf(id)).toBe(page);
  });
});
