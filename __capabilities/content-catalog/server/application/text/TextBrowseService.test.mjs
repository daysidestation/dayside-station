import { describe, it, expect, vi } from 'vitest';
import { TextBrowseService } from './TextBrowseService.mjs';
import { MediaDescriber } from '../MediaDescriber.mjs';

const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() });
const LEVEL = {
  id: 'text:scripture/bom', source: 'text', itemType: 'container', title: 'Book of Mormon', kind: 'collection',
  parents: [{ id: 'text:scripture', title: 'Scripture' }],
  items: [{ id: 'text:scripture/bom/alma', title: 'Alma', line2: '63 chapters', kind: 'book', playable: false, browsable: true }],
  total: 1,
};

function catalog({ list = LEVEL, source = 'text', fail = null } = {}) {
  return {
    resolve: vi.fn((id) => (id.startsWith('text:') ? { source, localId: id.slice(5) } : null)),
    getList: vi.fn(async () => { if (fail) throw fail; return list; }),
  };
}

describe('TextBrowseService', () => {
  it('answers the level in the browse shape and logs it at debug', async () => {
    const log = logger();
    const c = catalog();
    const out = await new TextBrowseService({ contentCatalog: c, logger: log }).browse('scripture/bom');
    expect(c.getList).toHaveBeenCalledWith({ source: 'text', localId: 'scripture/bom' }, 'text:scripture/bom');
    expect(out).toEqual({ kind: 'ok', level: {
      id: 'text:scripture/bom', title: 'Book of Mormon', kind: 'collection',
      parents: [{ id: 'text:scripture', title: 'Scripture' }], items: LEVEL.items, total: 1,
    } });
    expect(log.debug).toHaveBeenCalledWith('text.browse.served', { path: 'scripture/bom', items: 1, ms: expect.any(Number) });
  });

  it('not_found for a path that is no level, or no text source', async () => {
    expect(await new TextBrowseService({ contentCatalog: catalog({ list: null }) }).browse('nope')).toEqual({ kind: 'not_found' });
    expect(await new TextBrowseService({ contentCatalog: catalog({ source: 'readalong' }) }).browse('x')).toEqual({ kind: 'not_found' });
    expect(await new TextBrowseService({ contentCatalog: { resolve: () => null, getList: vi.fn() } }).browse('x')).toEqual({ kind: 'not_found' });
  });

  it('failed, logged, when the level cannot be read', async () => {
    const log = logger();
    const out = await new TextBrowseService({ contentCatalog: catalog({ fail: new Error('mount gone') }), logger: log }).browse('hymn');
    expect(out).toEqual({ kind: 'failed' });
    expect(log.warn).toHaveBeenCalledWith('text.browse.failed', { path: 'hymn', error: 'mount gone' });
  });

  describe('with a media describer', () => {
    const media = { mediaKind: 'poems' };
    const POEMS = {
      id: 'text:poem/remedy', title: 'Remedy', kind: 'series', thumbnail: '/remedy.jpg', metadata: media, parents: [],
      items: [
        { id: 'readalong:poetry/remedy/01', title: 'A Poem', kind: 'poem', playable: true, browsable: false, metadata: media },
        { id: 'readalong:poetry/remedy/02', title: 'Not here', kind: 'poem', playable: false, browsable: false },
      ],
      total: 2,
    };
    const browse = (list, mediaDescriber, log = logger()) => new TextBrowseService({ contentCatalog: catalog({ list }), mediaDescriber, logger: log }).browse('x');

    it('the level and its media rows carry terms, relations and art', async () => {
      const { level } = await browse(POEMS, new MediaDescriber());
      expect(level.terms).toMatchObject({ kind: 'poems', collection: 'poem collection', units: 'poems', ordinal: null });
      expect(level.art).toEqual({ url: '/remedy.jpg', shape: 'square' });
      expect(level.kind).toBe('series');
      expect(level.items[0].terms.ordinal).toBe('Poem 1 of 2');
      // A row with no media facts is left as it came, and the source's rows are not changed.
      expect(level.items[1]).toEqual(POEMS.items[1]);
      expect(POEMS.items[0].terms).toBeUndefined();
    });

    it('a row that opens a level has no ordinal', async () => {
      const root = { ...POEMS, items: [{ id: 'text:poem/remedy', title: 'Remedy', kind: 'series', playable: false, browsable: true, metadata: media }], total: 1 };
      const { level } = await browse(root, new MediaDescriber());
      expect(level.items[0].terms).toMatchObject({ collection: 'poem collection', ordinal: null });
    });

    it('one row that fails costs only its own description', async () => {
      const log = logger();
      const real = new MediaDescriber();
      const row = (n) => ({ id: `readalong:poetry/remedy/0${n}`, title: `Poem ${n}`, kind: 'poem', playable: true, browsable: false, metadata: media });
      const list = { ...POEMS, items: [row(1), row(2), row(3)], total: 3 };
      const describer = {
        containerKindOf: (...args) => real.containerKindOf(...args),
        describe(item, opts) { if (item.id.endsWith('02')) throw new Error('bad row'); return real.describe(item, opts); },
      };
      const { level } = await browse(list, describer, log);
      expect(level.items.map((item) => item.terms?.ordinal ?? null)).toEqual(['Poem 1 of 3', null, 'Poem 3 of 3']);
      expect(level.items[1]).toEqual(list.items[1]);
      expect(level.terms).toMatchObject({ collection: 'poem collection' });
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith('text.browse.describe_failed', { path: 'x', failed: 1, error: 'bad row' });
    });

    it('a description that fails leaves the level as it was', async () => {
      const log = logger();
      const out = await browse(POEMS, { containerKindOf: () => 'poems', describe() { throw new Error('boom'); } }, log);
      expect(out.level.items).toEqual(POEMS.items);
      expect(out.level.terms).toBeUndefined();
      expect(log.warn).toHaveBeenCalledWith('text.browse.describe_failed', { path: 'x', failed: 2, error: 'boom' });
      expect(log.warn).toHaveBeenCalledTimes(1);
    });
  });
});
