import { describe, it, expect } from 'vitest';
import { YamlTriggerConfigRepository } from '../../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs';

/**
 * The phone's tag admin writes: map a tag to content, and remove the mapping.
 * A mapped tag lives in books.yml and never stays in the inbox (unsorted.yml);
 * a removed one goes back to the inbox with its note and no content.
 */
function harness(nfcFiles = {}) {
  const disk = {
    'triggers/sources': { livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play-next' } },
    'triggers/responses': {},
    'triggers/endpoints': {},
    'triggers/nfc.observed': {},
  };
  for (const [file, blob] of Object.entries(nfcFiles)) disk[`triggers/bindings/nfc/${file}`] = blob;
  const loadFile = (p) => disk[p];
  const saveFile = (p, d) => { disk[p] = JSON.parse(JSON.stringify(d)); };
  const listDir = (p) => (p === 'triggers/bindings/nfc' ? Object.keys(nfcFiles).map((f) => `${f}.yml`) : []);
  const repo = new YamlTriggerConfigRepository({ saveFile, observedStore: null });
  const registry = repo.loadRegistry({ loadFile, listDir });
  const file = (name) => disk[`triggers/bindings/nfc/${name}`];
  return { repo, disk, registry, file };
}

const AT = '2026-12-16 10:00:00';

describe('describeNfcTag: what kind of tag is this uid', () => {
  it('names the file and kind of a book, a sticker, an inbox stub and a stranger', () => {
    const { repo } = harness({
      books: { '04aa': { note: 'Dumbo', plex: 620669 } },
      stickers: { '04bb': { note: 'Front door', action: 'scene', scene: 'lock-up' } },
      unsorted: { '04cc': { scanned_at: AT } },
    });
    expect(repo.describeNfcTag('04aa')).toMatchObject({ known: true, kind: 'content', file: 'books.yml', note: 'Dumbo' });
    expect(repo.describeNfcTag('04bb')).toMatchObject({ known: true, kind: 'sticker', file: 'stickers.yml' });
    expect(repo.describeNfcTag('04cc')).toMatchObject({ known: true, kind: 'unmapped', file: 'unsorted.yml' });
    expect(repo.describeNfcTag('04dd')).toEqual({ known: false, kind: 'unmapped', file: null, note: null, content: null });
  });

  it('reads the content id from the tag the way the resolver does', () => {
    const { repo } = harness({ books: { '04aa': { note: 'Dumbo', plex: 620669 } } });
    expect(repo.describeNfcTag('04:AA').content).toEqual({ key: 'plex', value: 620669, contentId: 'plex:620669' });
  });

  it('a tag with only a note and no content is unmapped even outside the inbox', () => {
    const { repo } = harness({ books: { '04aa': { note: 'no content yet' } } });
    expect(repo.describeNfcTag('04aa')).toMatchObject({ known: true, kind: 'unmapped', file: 'books.yml' });
  });
});

describe('setNfcContent: Create and Edit', () => {
  it('creates a mapping for a stranger in books.yml, with its note from the title', async () => {
    const { repo, file, registry } = harness({ books: { '04aa': { plex: 1 } }, unsorted: {} });
    const out = await repo.setNfcContent('04:BB', { key: 'plex', value: 620681 }, { noteIfEmpty: 'Jungle Book' });
    expect(out).toEqual({ created: true, file: 'books.yml' });
    expect(file('books')['04bb']).toEqual({ note: 'Jungle Book', plex: 620681 });
    expect(file('books')['04aa']).toEqual({ plex: 1 });
    expect(registry.nfc.tags['04bb'].global).toEqual({ note: 'Jungle Book', plex: 620681 });
  });

  it('maps an inbox tag: it moves to books.yml and leaves the inbox', async () => {
    const { repo, file } = harness({
      books: { '04aa': { plex: 1 } },
      unsorted: { '04cc': { scanned_at: AT, note: 'blue one' }, '04dd': { scanned_at: AT } },
    });
    const out = await repo.setNfcContent('04cc', { key: 'plex', value: 5 }, { noteIfEmpty: 'Title' });
    expect(out.created).toBe(false);
    expect(file('books')['04cc']).toEqual({ note: 'blue one', plex: 5 });
    expect(file('unsorted')).toEqual({ '04dd': { scanned_at: AT } });
  });

  it('an edit replaces the content and keeps the note the person typed', async () => {
    const { repo, file } = harness({ books: { '04aa': { note: 'Ear', plex: 674686 } } });
    await repo.setNfcContent('04aa', { key: 'plex', value: 111 }, { noteIfEmpty: 'Other Title' });
    expect(file('books')['04aa']).toEqual({ note: 'Ear', plex: 111 });
  });

  it('an edit to another source removes the old content key', async () => {
    const { repo, file } = harness({ books: { '04aa': { note: 'Ear', plex: 674686 } } });
    await repo.setNfcContent('04aa', { key: 'hymn', value: 12 }, {});
    expect(file('books')['04aa']).toEqual({ note: 'Ear', hymn: 12 });
  });

  it('leaves the other keys of the tag alone (a reading note, a home)', async () => {
    const { repo, file } = harness({ books: { '04aa': { note: 'Ear', plex: 1, home: 'bedroom' } } });
    await repo.setNfcContent('04aa', { key: 'plex', value: 2 }, {});
    expect(file('books')['04aa']).toEqual({ note: 'Ear', plex: 2, home: 'bedroom' });
  });

  it('refuses a sticker', async () => {
    const { repo, file } = harness({ stickers: { '04bb': { note: 'Door', action: 'scene', scene: 'x' } } });
    await expect(repo.setNfcContent('04bb', { key: 'plex', value: 1 }, {})).rejects.toMatchObject({ code: 'STICKER_TAG' });
    expect(file('stickers')['04bb']).toEqual({ note: 'Door', action: 'scene', scene: 'x' });
  });

  it('refuses a key that is not content (it would change what a tag does, not what it plays)', async () => {
    const { repo } = harness({ books: {} });
    await expect(repo.setNfcContent('04aa', { key: 'action', value: 'clear' }, {})).rejects.toMatchObject({ code: 'BAD_CONTENT' });
    await expect(repo.setNfcContent('04aa', { key: 'note', value: 'x' }, {})).rejects.toMatchObject({ code: 'BAD_CONTENT' });
    await expect(repo.setNfcContent('04aa', { key: 'plex', value: '' }, {})).rejects.toMatchObject({ code: 'BAD_CONTENT' });
  });

  it('in the legacy single-file layout it writes back to that file', async () => {
    const disk = {
      'triggers/sources': { livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play-next' } },
      'triggers/responses': {}, 'triggers/endpoints': {}, 'triggers/nfc.observed': {},
      'triggers/bindings/nfc': { '04aa': { note: 'Ear', plex: 1 } },
    };
    const repo = new YamlTriggerConfigRepository({ saveFile: (p, d) => { disk[p] = JSON.parse(JSON.stringify(d)); }, observedStore: null });
    repo.loadRegistry({ loadFile: (p) => disk[p], listDir: () => [] });
    await repo.setNfcContent('04bb', { key: 'plex', value: 2 }, { noteIfEmpty: 'New' });
    expect(disk['triggers/bindings/nfc']).toEqual({ '04aa': { note: 'Ear', plex: 1 }, '04bb': { note: 'New', plex: 2 } });
  });
});

describe('removeNfcContent: Remove', () => {
  it('moves the tag back to the inbox with its note, no content and a scanned_at', async () => {
    const { repo, file, registry } = harness({
      books: { '04aa': { note: 'Ear', plex: 674686 }, '04ab': { note: 'Keep', plex: 2 } },
      unsorted: { '04dd': { scanned_at: AT } },
    });
    const out = await repo.removeNfcContent('04aa', { scannedAt: '2026-12-16 11:00:00' });
    expect(out).toEqual({ removed: true, file: 'unsorted.yml' });
    expect(file('books')).toEqual({ '04ab': { note: 'Keep', plex: 2 } });
    expect(file('unsorted')).toEqual({ '04dd': { scanned_at: AT }, '04aa': { note: 'Ear', scanned_at: '2026-12-16 11:00:00' } });
    expect(registry.nfc.tags['04aa'].global).toEqual({ note: 'Ear', scanned_at: '2026-12-16 11:00:00' });
  });

  it('keeps the other keys that are not content (home) out of the inbox stub', async () => {
    const { repo, file } = harness({ books: { '04aa': { note: 'Ear', plex: 1, home: 'bedroom' } } , unsorted: {} });
    await repo.removeNfcContent('04aa', { scannedAt: AT });
    expect(file('unsorted')['04aa']).toEqual({ note: 'Ear', scanned_at: AT });
  });

  it('a tag already in the inbox stays there and nothing changes', async () => {
    const { repo, file } = harness({ books: { '04aa': { plex: 1 } }, unsorted: { '04cc': { scanned_at: AT } } });
    const out = await repo.removeNfcContent('04cc', { scannedAt: '2026-12-16 11:00:00' });
    expect(out).toEqual({ removed: false, file: 'unsorted.yml' });
    expect(file('unsorted')).toEqual({ '04cc': { scanned_at: AT } });
  });

  it('a tag nobody knows is reported, not invented', async () => {
    const { repo } = harness({ books: { '04aa': { plex: 1 } } });
    await expect(repo.removeNfcContent('04zz', { scannedAt: AT })).rejects.toMatchObject({ code: 'UNKNOWN_TAG' });
  });

  it('refuses a sticker', async () => {
    const { repo } = harness({ stickers: { '04bb': { note: 'Door', action: 'scene', scene: 'x' } } });
    await expect(repo.removeNfcContent('04bb', { scannedAt: AT })).rejects.toMatchObject({ code: 'STICKER_TAG' });
  });

  it('with no inbox file yet it creates one', async () => {
    const { repo, disk } = harness({ books: { '04aa': { note: 'Ear', plex: 1 } } });
    await repo.removeNfcContent('04aa', { scannedAt: AT });
    expect(disk['triggers/bindings/nfc/unsorted']).toEqual({ '04aa': { note: 'Ear', scanned_at: AT } });
    expect(disk['triggers/bindings/nfc/books']).toEqual({});
  });
});
