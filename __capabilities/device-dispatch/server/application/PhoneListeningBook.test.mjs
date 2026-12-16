import { describe, it, expect } from 'vitest';
import { createPhoneListeningBook } from './PhoneListeningBook.mjs';
import { buildTriggerRegistry } from '../adapters/parsers/buildTriggerRegistry.mjs';

const ITEMS = {
  1: { type: 'album', title: 'Bravo Songs', artist: 'Zed', album: 'Bravo Songs' },
  2: { type: 'album', title: 'Alpha Songs', artist: 'Amy', album: 'Alpha Songs' },
  3: { type: 'track', title: 'Track Three', artist: 'Amy', album: 'Alpha Songs', parentRatingKey: '2', trackIndex: 2 },
  4: { type: 'track', title: 'Track Four', artist: 'Amy', album: 'Alpha Songs', parentRatingKey: '2', trackIndex: 1 },
  5: { type: 'album', title: 'Refused Album', artist: 'Bob' },
  6: { type: 'artist', title: 'An Artist' },
  7: { type: 'album', title: 'Not Playable', playable: false },
  8: { type: 'movie', title: 'Charlie Film' },
  9: { type: 'album', title: 'Delta Songs' },
};
const item = (key) => ({ ...ITEMS[key], id: `plex:${key}`, ratingKey: String(key), source: 'plex', labels: ITEMS[key].labels ?? [] });

function book(readerFields = {}, { codes = {}, candidates = ['1', '2', '5', '6', '7', '8'], tracks = { 2: ['4', '3'] }, refused = ['5'] } = {}) {
  const phone = buildTriggerRegistry({ phone: {
    readers: { hall: {
      target: 'spk', listen: { port: 5514, prefix: '9' }, media_policy: { libraries: [1] },
      catalog: { enabled: true, sheet_id: 'book', sections: [{ id: 'all', style: 'dense' }] },
      ...readerFields,
    } },
    codes,
  } }).phone;
  return createPhoneListeningBook({
    getPhoneRegistry: () => phone,
    contentIdResolver: { resolve: (id) => (id.startsWith('plex:') ? { source: 'plex' } : null) },
    listCandidates: async () => candidates.map((k) => `plex:${k}`),
    lookupItem: async (id) => (ITEMS[id.slice(5)] ? item(id.slice(5)) : null),
    listTracks: async (albumId) => tracks[albumId] ?? [],
    createGate: () => ({ decide: async (it) => ({ effect: refused.includes(it.ratingKey) ? 'deny' : 'allow' }) }),
    loadArtwork: async (it) => `art:${it.ratingKey}`,
  });
}
const rows = async (b, blockId = 'all') => b.providers['phone.catalog'](null, { sheetId: 'book', blockId });
const guide = async (b) => b.providers['phone.guide'](null, { sheetId: 'book' });

describe('listening book — eligibility', () => {
  it('prints approved, playable, printable items sorted by title, with the prefix, by rating key when direct dial resolves to them', async () => {
    const b = book({ direct_dial: 'plex' });
    expect((await rows(b)).map((r) => [r.code, r.label])).toEqual([
      ['92', 'Alpha Songs'], ['91', 'Bravo Songs'], ['98', 'Charlie Film'],
    ]);
  });

  it('leaves out an item with no rating-key dial and no alias', async () => {
    expect(await rows(book())).toEqual([]);
  });

  it('prints the first alias in numeric order when direct dial is off', async () => {
    const b = book({}, { codes: { 30: { plex: 1 }, 4: { plex: 1 }, 77: { plex: 2 } } });
    expect((await rows(b)).map((r) => [r.code, r.label])).toEqual([['977', 'Alpha Songs'], ['94', 'Bravo Songs']]);
  });

  it('uses an alias when a code or override takes the rating key for something else', async () => {
    const b = book({ direct_dial: 'plex', overrides: { 1: { plex: 9 }, 55: { plex: 1 } } });
    const printed = Object.fromEntries((await rows(b)).map((r) => [r.label, r.code]));
    expect(printed['Bravo Songs']).toBe('955');
    // Item 9 is still reachable by its own rating key, which wins over its alias 1.
    expect(printed['Delta Songs']).toBe('99');
  });

  it('never prints a binding whose meaning changes with when or variants', async () => {
    const b = book({}, { codes: { 40: { plex: 1, when: { days: ['saturday'] } }, 41: { plex: 2, variants: [{ when: { days: ['sunday'] }, plex: 8 }] } } });
    expect(await rows(b)).toEqual([]);
  });

  it('prints only play bindings: a non-play alias is not a printable number', async () => {
    const b = book({}, { codes: { 20: { plex: 1, action: 'play-next' }, 21: { plex: 2 } } });
    expect((await rows(b)).map((r) => r.code)).toEqual(['921']);
  });

  it('prints nothing when the reader has no media policy, even for aliases', async () => {
    const b = book({ media_policy: undefined }, { codes: { 21: { plex: 2 } } });
    expect(await rows(b)).toEqual([]);
  });

  it('a track is printed only when listed by include_ids (or expanded) or by alias_codes', async () => {
    const b = book({ direct_dial: 'plex', catalog: { enabled: true, sheet_id: 'book', sections: [
      { id: 'all', style: 'dense' },
      { id: 'tracks', style: 'dense', include_ids: [2], expand_album_tracks: true },
      { id: 'aliased', style: 'dense', alias_codes: ['60'] },
    ] } }, { candidates: ['2', '3', '4'], codes: { 60: { plex: 3 } } });
    expect((await rows(b, 'all')).map((r) => r.label)).toEqual(['Alpha Songs']);
    expect((await rows(b, 'tracks')).map((r) => r.label)).toEqual(['Track Four', 'Track Three']);
    expect((await rows(b, 'aliased')).map((r) => [r.code, r.label])).toEqual([['960', 'Track Three']]);
  });

  it('print_labels narrows a section and never approves a refused item', async () => {
    ITEMS[1].labels = ['Bedtime']; ITEMS[5].labels = ['bedtime'];
    try {
      const b = book({ direct_dial: 'plex', catalog: { enabled: true, sheet_id: 'book', sections: [{ id: 'all', style: 'dense', print_labels: ['BEDTIME'] }] } });
      expect((await rows(b)).map((r) => r.label)).toEqual(['Bravo Songs']);
    } finally {
      delete ITEMS[1].labels; delete ITEMS[5].labels;
    }
  });

  it('config is null for an unknown or disabled book, and two readers on one sheet_id is an error', async () => {
    expect(book().config('other')).toBeNull();
    expect(book({ catalog: { enabled: false, sheet_id: 'book' } }).config('book')).toBeNull();
    const phone = buildTriggerRegistry({ phone: { readers: {
      a: { target: 'x', catalog: { enabled: true, sheet_id: 'book' } },
      b: { target: 'y', catalog: { enabled: true, sheet_id: 'book' } },
    } } }).phone;
    const twice = createPhoneListeningBook({ getPhoneRegistry: () => phone, createGate: () => ({}) });
    expect(() => twice.config('book')).toThrow(/Several phone readers/);
  });
});

describe('listening book — layouts', () => {
  it('lays out the guide block then each section with its default grid, and honours columns and rows', () => {
    const b = book({ catalog: { enabled: true, sheet_id: 'book', title: 'Our Book', sections: [
      { id: 'f', style: 'featured', title: 'Favourites' },
      { id: 'd', style: 'dense' },
      { id: 'r', style: 'dense', rows: 10, columns: 4 },
      { id: 'h', style: 'grouped' },
      { id: 'g', style: 'grouped', columns: 2, start_new_page: true },
    ] } });
    const spec = b.config('book');
    expect(spec.title).toBe('Our Book');
    expect(spec.blocks.map((block) => [block.id, block.source, block.grid, block.cell.style, block.cell.aspect])).toEqual([
      ['guide', 'phone.guide', { cols: 1, rows: 24 }, 'guide', 25],
      ['f', 'phone.catalog', { cols: 2, rows: 3 }, 'featured', 1.7],
      ['d', 'phone.catalog', { cols: 3, rows: 24 }, 'dense', 6],
      ['r', 'phone.catalog', { cols: 4, rows: 10 }, 'dense', 6],
      ['h', 'phone.catalog', { cols: 1, rows: 24 }, 'grouped', 17],
      ['g', 'phone.catalog', { cols: 2, rows: 24 }, 'grouped', 10],
    ]);
    expect(spec.blocks[5].start_new_page).toBe(true);
    expect(spec.blocks.slice(1).every((block) => block.divider === true)).toBe(true);
  });

  it('featured prints artwork by default; dense does not unless show.artwork is set', async () => {
    const featured = book({ direct_dial: 'plex', catalog: { enabled: true, sheet_id: 'book', sections: [{ id: 'all', style: 'featured' }] } });
    expect((await rows(featured))[0].cover).toBe('art:2');
    expect((await rows(book({ direct_dial: 'plex' })))[0].cover).toBeNull();
    const dense = book({ direct_dial: 'plex', catalog: { enabled: true, sheet_id: 'book', sections: [{ id: 'all', style: 'dense', show: { artwork: true } }] } });
    expect((await rows(dense))[0].cover).toBe('art:2');
  });

  it('grouped rows go under artist headings sorted by heading, and an entry with no artist goes under Other selections', async () => {
    const b = book({ direct_dial: 'plex', catalog: { enabled: true, sheet_id: 'book', sections: [{ id: 'all', style: 'grouped' }] } });
    expect((await rows(b)).map((r) => (r.kind === 'group' ? `# ${r.label}` : r.label))).toEqual([
      '# Amy', 'Alpha Songs', '# Other selections', 'Charlie Film', '# Zed', 'Bravo Songs',
    ]);
  });

  it('album grouping keeps track order under the album heading', async () => {
    const b = book({ direct_dial: 'plex', catalog: { enabled: true, sheet_id: 'book', sections: [
      { id: 'all', style: 'dense', group_by: 'album', include_ids: [3, 4] },
    ] } }, { candidates: [] });
    expect((await rows(b)).map((r) => (r.kind === 'group' ? `# ${r.label}` : `${r.label} ${r.code}`))).toEqual([
      '# Alpha Songs', 'Track Four 94', 'Track Three 93',
    ]);
  });

  it('the guide names the first number, the speaker, the prefix, each selector and each command', async () => {
    const b = book({
      direct_dial: 'plex',
      parameters: [{ name: 'destination', values: { 2: 'tv', 3: 'den' } }],
      volume_presets: { low: 25, high: 80 },
      commands: { '0*001': { action: 'volume', preset: 'low' }, '0*1': { action: 'next' }, '0*2': { action: 'previous' }, '0*9': { action: 'seek-back', seconds: 10 } },
      catalog: { enabled: true, sheet_id: 'book', speaker_label: 'the blue speaker', destination_labels: { tv: 'the TV' }, sections: [{ id: 'all', style: 'dense' }] },
    });
    expect(await guide(b)).toEqual([
      { label: 'Pick up the handset, dial the number in this book, then press #.' },
      { code: '92#', label: 'Try this number' },
      { label: 'Playback starts on the blue speaker.' },
      { label: 'Use the wall switch to turn the speaker on or off.' },
      { label: 'The reader prefix 9 is already included in the printed numbers.' },
      { code: '*2', label: 'Before #, add this suffix to play on the TV.' },
      { code: '*3', label: 'Before #, add this suffix to play on den.' },
      { code: '90*001#', label: 'Low volume (25%)' },
      { code: '90*1#', label: 'Next item' },
      { code: '90*2#', label: 'Previous item' },
      { code: '90*9#', label: 'Back 10 seconds' },
    ]);
  });

  it('the guide lists only what is configured and falls back to the target ID', async () => {
    const b = book({ listen: { port: 1, prefix: '' } }, { candidates: [] });
    expect(await guide(b)).toEqual([
      { label: 'Pick up the handset, dial the number in this book, then press #.' },
      { label: 'Playback starts on spk.' },
      { label: 'Use the wall switch to turn the speaker on or off.' },
    ]);
  });
});
