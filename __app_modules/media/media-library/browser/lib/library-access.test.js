import { describe, expect, it } from 'vitest';
import { itemAccess } from './itemAccess.js';

describe('Library actions and window destinations', () => {
  it.each([
    [{ id: 'console:snes' }, 'unplayable', 'catalog'],
    [{ id: 'game:snes/sample' }, 'game', 'game'],
    [{ id: 'game:snes/sample', metadata: { runtimes: [] } }, 'unplayable', 'detail'],
    [{ capabilities: ['queueable'] }, 'collection', 'queue'],
    [{ capabilities: ['playable', 'queueable'] }, 'leaf', 'play'],
    [{ type: 'camera' }, 'show', 'play'],
    [{ type: 'image' }, 'show', 'art'],
    [{ type: 'comic' }, 'pages', 'read'],
    [{ type: 'ebook', fileFormat: 'mobi' }, 'unplayable', 'detail'],
  ])('classifies %o', (record, kind, window) => {
    expect(itemAccess(record)).toMatchObject({ kind, window });
  });
});
