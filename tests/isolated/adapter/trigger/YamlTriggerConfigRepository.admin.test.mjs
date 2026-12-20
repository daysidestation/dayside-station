import { describe, it, expect } from 'vitest';
import { YamlTriggerConfigRepository } from '../../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs';

/**
 * The phone's tag admin writes: map a tag to content, and remove the mapping.
 * A mapped tag lives in books.yml and never stays in the inbox (unsorted.yml);
 * a removed one goes back to the inbox with its note and no content.
 */
function harness(nfcFiles = {}, beforeSave = () => {}) {
  const disk = {
    'triggers/sources': { livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play-next' } },
    'triggers/responses': {},
    'triggers/endpoints': {},
    'triggers/nfc.observed': {},
  };
  for (const [file, blob] of Object.entries(nfcFiles)) disk[`triggers/bindings/nfc/${file}`] = blob;
  const loadFile = (p) => disk[p];
  const saveFile = (p, d) => { beforeSave(p); disk[p] = JSON.parse(JSON.stringify(d)); };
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
    expect(repo.describeNfcTag('04dd')).toEqual({ known: false, kind: 'unmapped', file: null, note: null, content: null, editable: true });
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

it('mixedCardResolvesConsistentlyAfterReload', async () => {
  const { build } = await import('../../composition/phoneNfcFixtures.mjs');
  const { NfcResolver } = await import('../../../../__capabilities/device-dispatch/server/domain/services/NfcResolver.mjs');
  const prefix = 'triggers/bindings/nfc/';
  const { repo, disk } = build({ files: {
    'triggers/sources': {
      study: { modality: 'nfc', target: 'printer', action: 'play', learner_action: 'print-agenda' },
      livingroom: { modality: 'nfc', target: 'screen', action: 'play', learner_action: 'reading-session' },
    },
    [prefix + 'cards']: { '04dd': { school_learner: 'learner', plex: 9, study: { target: 'printer' } } },
  } });
  const reload = () => repo.loadRegistry({ loadFile: p => disk[p], listDir: () => Object.keys(disk).filter(p => p.startsWith(prefix)).map(p => p.slice(prefix.length) + '.yml') }).nfc;
  let registry = reload();
  const resolveAt = (location, value) => NfcResolver.resolve({ registry, location, value });
  expect(repo.describeNfcTag('04:DD').kind).toBe('person');
  expect(resolveAt('study', '04dd').action).toBe('print-agenda');
  expect(resolveAt('livingroom', '04dd').action).toBe('reading-session');
  await repo.replaceAssignment('04dd', { kind: 'content', contentId: 'plex:17' });
  const afterMedia = reload().tags['04dd'];
  expect(afterMedia.global).not.toHaveProperty('school_learner');
  await repo.replaceAssignment('04dd', { kind: 'person', personId: 'learner' });
  const afterPerson = reload().tags['04dd'];
  expect(afterPerson.global).not.toHaveProperty('plex');
  const filesContaining = uid => Object.keys(disk).filter(p => p.startsWith(prefix) && disk[p][uid]).map(p => p.slice(prefix.length));
  expect(filesContaining('04dd')).toEqual(['cards']);
  expect(repo.describeNfcTag('04aa').content.contentId).toBe('plex:620669');
});

it('protectedStickerCannotBeReplaced', async () => {
  const { repo } = harness({ stickers: { '04dd': { action: 'clear', target: 'screen', when: { time: '06:00-23:00' }, require: 'biometric' } } });
  const protectedSticker = repo.describeNfcTag('04dd');
  expect(protectedSticker.editable).toBe(false);
  await expect(repo.replaceAssignment('04dd', { kind: 'person', personId: 'learner' })).rejects.toMatchObject({ code: 'STICKER_TAG' });
});

it('restores the destination and leaves the live assignment intact after the second write fails', async () => {
  let writes = 0;
  const { repo, file } = harness({ cards: { '04dd': { school_learner: 'learner' } }, stickers: {} }, () => {
    if (++writes === 2) throw Error('disk full');
  });
  const assignment = { kind: 'action', trigger: { action: 'play', target: 'screen', contentId: 'plex:1' } };
  await expect(repo.replaceAssignment('04dd', assignment)).rejects.toThrow('disk full');
  expect(file('stickers')).toEqual({});
  expect(repo.describeNfcTag('04dd').kind).toBe('person');
  await repo.replaceAssignment('04dd', assignment);
  expect(repo.listNfcTags()).toMatchObject([{ uid: '04dd', kind: 'action' }]);
  await repo.removeNfcContent('04dd', { scannedAt: AT });
  expect(file('stickers')).toEqual({});
  expect(file('unsorted')['04dd']).toEqual({ scanned_at: AT });
  await repo.replaceAssignment('04dd', { kind: 'person', personId: 'learner' });
  expect(file('unsorted')).toEqual({});
});

it('restores every writable destination even when the old file stays read-only', async () => {
  const cards = { '04dd': { school_learner: 'learner' } };
  const { repo, file } = harness({ cards, books: {} }, path => {
    if (path.endsWith('/cards')) throw Error('read-only');
  });
  await expect(repo.replaceAssignment('04dd', { kind: 'content', contentId: 'plex:17' })).rejects.toThrow('read-only');
  expect(file('books')).toEqual({});
  expect(file('cards')).toEqual(cards);
  const restarted = harness({ cards: file('cards'), books: file('books') });
  expect(restarted.repo.describeNfcTag('04dd').kind).toBe('person');
});

it('uses explicit content first and protects mixed sources from lossy editing', () => {
  const { repo } = harness({ books: { '04dd': { content: 'plex:42' }, '04ee': { plex: 5, content: 'plex:42' } } });
  expect(repo.describeNfcTag('04dd')).toMatchObject({ kind: 'content', content: { contentId: 'plex:42' } });
  expect(repo.describeNfcTag('04ee')).toMatchObject({ editable: false, content: { contentId: 'plex:42' } });
});

it.each([
  [{ plex: 2, target: 'screen' }, 'sticker'],
  [{ plex: 2, end: 'tv-off' }, 'content'],
  [{ action: 'scene', phone_action: true, scene: 'scene.test', params: { custom: true } }, 'action'],
  [{ livingroom: { target: 'screen' } }, 'sticker'],
  [{ livingroom: { action: 'clear' } }, 'sticker'],
  [{ school_learner: 'alex', action: 'scene', scene: 'scene.test' }, 'person'],
])('protects advanced assignment %j', async (rule, kind) => {
  const { repo, file } = harness({ books: { '04dd': rule } });
  expect(repo.describeNfcTag('04dd')).toMatchObject({ editable: false, kind });
  await expect(repo.replaceAssignment('04dd', { kind: 'person', personId: 'other' })).rejects.toMatchObject({ code: 'STICKER_TAG' });
  await expect(repo.removeNfcContent('04dd', { scannedAt: AT })).rejects.toMatchObject({ code: 'STICKER_TAG' });
  expect(file('books')['04dd']).toEqual(rule);
});

it.each([null, {kind:'person',personId:'other'}, {kind:'content',contentId:'plex:1'}, {kind:'action',trigger:{action:'scene',scene:'eve'}}])(
  'clears the previous person note on change to %j', async assignment => {
    const { repo, disk } = harness({ cards: { '04dd': { school_learner: 'a', note: 'private' } } });
    await repo.replaceAssignment('04dd', {kind:'person',personId:'a'});
    expect(repo.describeNfcTag('04dd').note).toBe('private');
    if (assignment) await repo.replaceAssignment('04dd', assignment);
    else await repo.removeNfcContent('04dd', { scannedAt: AT });
    expect(repo.describeNfcTag('04dd').note).toBeNull();
    expect(JSON.stringify(disk)).not.toContain('private');
  });
