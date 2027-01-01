// Addendum item 7: one menu table, so labels never drift between menus.
import { describe, it, expect } from 'vitest';
import { itemMenuEntries, moveMenuEntries, MENU_LABELS, menuItemKind, splitItemMenu, resumeLabel } from "./itemMenuTable.js";

const labels = (entries) => entries.filter((e) => !e.divider).map((e) => e.label);
const kinds = (entries) => entries.filter((e) => !e.divider).map((e) => e.kind);

describe('itemMenuEntries', () => {
  it('a row and a tile say the same words for the same verbs', () => {
    const where = { elsewhere: true, short: 'Office Screen', sentence: 'Play on Office Screen' };
    const row = itemMenuEntries({ surface: 'row', kind: 'leaf', where });
    const tile = itemMenuEntries({ surface: 'tile', kind: 'leaf', where });
    const shared = ['playNow', 'playHere', 'playNext', 'playFirst', 'add', 'playOn', 'addOn', 'details'];
    for (const k of shared) {
      expect(row.find((e) => e.kind === k)?.label).toBe(tile.find((e) => e.kind === k)?.label);
    }
    expect(labels(row)).toEqual(expect.arrayContaining([
      'Play on Office Screen', 'Play here', 'Play Next on Office Screen', 'Play First on Office Screen',
      'Add to Queue on Office Screen', 'Play on…', 'Add on…', 'Open detail',
    ]));
  });

  it('plays here: plain verbs, no Play here', () => {
    const entries = itemMenuEntries({ surface: 'tile', kind: 'leaf' });
    expect(labels(entries).slice(0, 4)).toEqual(['Play Now', 'Play Next', 'Play First', 'Add to Queue']);
    expect(kinds(entries)).not.toContain('playHere');
  });

  it('a collection shuffles and has no watched marks; a still is shown, not played, on a screen', () => {
    const coll = kinds(itemMenuEntries({ surface: 'row', kind: 'collection' }));
    expect(coll).toContain('shuffle');
    expect(coll).not.toContain('watched');
    expect(itemMenuEntries({ surface: 'row', kind: 'show' }).find((e) => e.kind === 'playOn').label).toBe('Show on…');
  });

  it('household verbs follow what is known: favourite toggles, watched marks, removal only in a list', () => {
    const k = kinds(itemMenuEntries({ surface: 'tile', kind: 'leaf', favourite: true, watched: true, removable: true }));
    expect(k).toEqual(expect.arrayContaining(['unfavourite', 'unwatched', 'hide']));
    expect(k).not.toContain('watched');
    expect(kinds(itemMenuEntries({ surface: 'row', kind: 'leaf', household: false }))).not.toContain('favourite');
  });

  it('an item already on a screen offers Open <screen> (item 5); Continue comes first', () => {
    const entries = itemMenuEntries({ surface: 'tile', kind: 'collection', playingOn: { name: 'Office Screen' }, continueLabel: 'Continue S2E7' });
    expect(labels(entries).slice(0, 2)).toEqual(['Continue S2E7', 'Open Office Screen']);
  });

  it('Play Next carries its press-and-hold front offer; no trailing or doubled dividers', () => {
    const entries = itemMenuEntries({ surface: 'row', kind: 'leaf', household: false });
    expect(entries.find((e) => e.kind === 'playNext').hold).toBe('playFirst');
    expect(entries[entries.length - 1].divider).toBeUndefined();
    expect(entries.some((e, i) => e.divider && entries[i + 1]?.divider)).toBe(false);
  });

  it('a window of its own is offered on every surface and kind, where there are windows', () => {
    for (const surface of ['row', 'tile', 'detail', 'queue']) {
      for (const kind of ['leaf', 'collection', 'show', 'game', 'pages', 'unplayable']) {
        expect(kinds(itemMenuEntries({ surface, kind, windows: true }))).toContain('openWindow');
        expect(kinds(itemMenuEntries({ surface, kind }))).not.toContain('openWindow');
      }
    }
  });

  it('a game is sent to a screen: nothing queues it or plays it here, on any surface', () => {
    for (const surface of ['row', 'tile']) {
      const entries = itemMenuEntries({ surface, kind: menuItemKind({ game: true }), where: { elsewhere: true, short: 'Den TV', sentence: 'Play on Den TV' }, playingOn: { name: 'Den TV' }, removable: true, quality: true });
      expect(kinds(entries)).toEqual(['playNow', 'openScreen', 'details', 'favourite', 'hide']);
      expect(entries[0].label).toBe('Play on Den TV');
      expect(splitItemMenu(entries)).toEqual(entries);
    }
  });

  it('Move to… starts with this page, by the name it is given', () => {
    const move = moveMenuEntries([{ id: 'tv', label: 'Living Room TV' }], 'This browser');
    expect(move.heading).toBe(MENU_LABELS.moveHeading);
    expect(move.entries.map((e) => e.label)).toEqual(['This browser', 'Living Room TV']);
  });
});

// Owner ruling 2026-11-26: the info view is PLAY, Play here, Play on… and a More ⋯.
describe('itemMenuEntries: the info view More ⋯', () => {
  const where = { elsewhere: true, short: 'Office Screen', sentence: 'Play on Office Screen' };
  const groups = (entries) => entries.reduce((acc, e) => {
    if (e.divider) acc.push([]); else acc[acc.length - 1].push(e.label);
    return acc;
  }, [[]]);

  it('a film: the queue named for its screen, Show briefly, Quality, then household', () => {
    const entries = itemMenuEntries({ surface: 'detail', kind: 'leaf', where, quality: true });
    expect(groups(entries)).toEqual([
      ['Play Next on Office Screen', 'Play First on Office Screen', 'Add to Queue on Office Screen', 'Add on…'],
      ['Show briefly on…'],
      ['Quality…'],
      ['Add to favourites', 'Mark watched', 'Mark unwatched'],
    ]);
    // Row 1 holds these; More never repeats them.
    for (const k of ['playNow', 'playHere', 'playOn', 'details', 'hide']) expect(kinds(entries)).not.toContain(k);
  });

  it('audio here: plain queue words, no Quality when the item takes none', () => {
    const entries = itemMenuEntries({ surface: 'detail', kind: 'leaf' });
    expect(groups(entries)).toEqual([
      ['Play Next', 'Play First', 'Add to Queue', 'Add on…'],
      ['Show briefly on…'],
      ['Add to favourites', 'Mark watched', 'Mark unwatched'],
    ]);
  });

  it('a show: Shuffle named for its screen leads the queue; no watched marks', () => {
    const entries = itemMenuEntries({ surface: 'detail', kind: 'collection', where, favourite: true });
    expect(groups(entries)[0]).toEqual(['Shuffle on Office Screen', 'Play Next on Office Screen', 'Play First on Office Screen', 'Add to Queue on Office Screen', 'Add on…']);
    expect(labels(entries)).toContain('Remove from favourites');
    expect(kinds(entries)).not.toContain('watched');
    expect(kinds(entries)).not.toContain('unwatched');
    expect(entries.find((e) => e.label === 'Shuffle on Office Screen').kind).toBe('shuffle');
  });
});

describe('splitItemMenu (smart long lists)', () => {
  it.each(['row', 'title', 'tile'])('puts the window beside Play on in the %s menu', surface => {
    const entries = splitItemMenu(itemMenuEntries({ surface, kind: 'leaf', windows: true }), surface);
    expect(kinds(entries.filter(entry => !entry.more))).toEqual(['playNow', 'playOn', 'openWindow', 'playNext', 'add']);
  });
  it('Play, Play on…, Play Next and Add to Queue first; the rest behind More with tidy dividers', () => {
    const where = { elsewhere: true, short: 'Office Screen', sentence: 'Play on Office Screen' };
    const entries = splitItemMenu(itemMenuEntries({ surface: 'row', kind: 'leaf', where }));
    const top = entries.filter((e) => !e.more);
    expect(top.map((e) => e.kind)).toEqual(['playNow', 'playOn', 'playNext', 'add']);
    const more = entries.filter((e) => e.more);
    expect(more.filter((e) => !e.divider).map((e) => e.kind))
      .toEqual(['playHere', 'playFirst', 'addOn', 'details', 'favourite', 'watched', 'unwatched']);
    expect(more[0].divider).toBeUndefined();
    expect(more[more.length - 1].divider).toBeUndefined();
    expect(more.some((e, i) => e.divider && more[i + 1]?.divider)).toBe(false);
  });

  it('Continue takes the Play place when there is a next part; Play Now goes behind More', () => {
    const entries = splitItemMenu(itemMenuEntries({ surface: 'tile', kind: 'collection', continueLabel: 'Continue S2E7', playingOn: { name: 'Office Screen' } }));
    expect(entries.filter((e) => !e.more).map((e) => e.label)).toEqual(['Continue S2E7', 'Play on…', 'Play Next', 'Add to Queue']);
    expect(entries.filter((e) => e.more).map((e) => e.kind)).toEqual(expect.arrayContaining(['playNow', 'openScreen', 'shuffle']));
  });
});

describe('the menu of a title at the pointer', () => {
  const at = (where, more = {}) => splitItemMenu(itemMenuEntries({ surface: 'title', where, ...more }), 'title');
  const top = (entries) => labels(entries.filter((e) => !e.more));
  const away = { elsewhere: true, short: 'Den TV', sentence: 'Play on Den TV' };
  it('its own verb at the destination, here, on another one, then as the ⋯ has it', () => {
    expect(top(at(away))).toEqual(['Play on Den TV', 'Play here', 'Play on…', 'Play Next on Den TV', 'Add to Queue on Den TV']);
    expect(top(at({}))).toEqual(['Play Now', 'Play on…', 'Play Next', 'Add to Queue']);
    expect(top(at(away, { kind: 'collection', continueLabel: 'Continue S2E7' }))[0]).toBe('Continue S2E7 on Den TV');
  });
  it('with no destination chosen it asks once, and offers here', () => {
    expect(top(at({ ask: true, sentence: 'Play on…' })).slice(0, 2)).toEqual(['Play on…', 'Play here']);
    expect(kinds(at({ ask: true }))).not.toContain('playNow');
  });
  it('the first entry says what is known of a destination that does not report', () => {
    expect(at({ ...away, note: 'Not reporting' })[0]).toMatchObject({ label: 'Play on Den TV', note: 'Not reporting' });
    expect(at({ ...away, note: 'Not reporting' }, { kind: 'game' })[0]).toMatchObject({ label: 'Play on Den TV', note: 'Not reporting' });
  });
});

describe('something to read, on every surface', () => {
  const read = (where) => labels(itemMenuEntries({ surface: 'row', kind: 'pages', household: false, where: { read: where } }));
  it('is read where Read goes, here, or on another screen', () => {
    expect(read({ label: 'Read on Den TV', elsewhere: true })).toEqual(['Read on Den TV', 'Read here', 'Read on…', 'Open detail']);
    expect(read({ label: 'Read' })).toEqual(['Read', 'Read on…', 'Open detail']);
    expect(read({ label: 'Read on…', asks: true })).toEqual(['Read here', 'Read on…', 'Open detail']);
  });
});

describe('resume names its point (jellyfin study rec 10, owner-approved 2026-11-27)', () => {
  it('names each screen that shows pages, with what it would take the place of', () => {
    const entries = itemMenuEntries({ surface: 'row', kind: 'pages', household: false, where: { read: { label: 'Read', screens: [{ id: 'den-tv', name: 'Den TV', note: 'Playing · will be replaced' }, { id: 'office', name: 'Office' }] } } });
    expect(entries.slice(0, 4)).toEqual([
      { kind: 'read', label: 'Read' },
      { kind: 'readOn:den-tv', label: 'Read on Den TV', note: 'Playing · will be replaced' },
      { kind: 'readOn:office', label: 'Read on Office' },
      { kind: 'playOn', label: 'Another screen…' },
    ]);
  });
  it('PLAY reads Resume … · 42:10 and More offers From the start', () => {
    expect(resumeLabel('Resume on Office Screen', 2530)).toEqual({ words: 'Resume on Office Screen', time: '42:10' });
    expect(resumeLabel('Continue here', 3723)).toEqual({ words: 'Continue here', time: '1:02:03' });
    expect(resumeLabel('Resume on Office Screen', null)).toEqual({ words: 'Resume on Office Screen', time: null });
    const entries = itemMenuEntries({ surface: 'detail', kind: 'leaf', resumable: true });
    expect(entries[0]).toEqual({ kind: 'fromStart', label: 'From the start' });
    expect(itemMenuEntries({ surface: 'detail', kind: 'leaf' }).map((e) => e.kind)).not.toContain('fromStart');
  });
});

describe('itemMenuEntries: a queue row ⋯ (Now Playing ruling 2026-11-27)', () => {
  const kinds = (entries) => entries.map((e) => (e.divider ? '|' : e.kind));
  it('a later row: Play Now, move up / down, remove, then its detail', () => {
    const entries = itemMenuEntries({ surface: 'queue', queue: { current: false, first: false, last: false } });
    expect(kinds(entries)).toEqual(['playNow', 'moveUp', 'moveDown', 'remove', '|', 'details']);
    expect(entries.map((e) => e.label).filter(Boolean)).toEqual(['Play Now', 'Move up', 'Move down', 'Remove from queue', 'Open detail']);
  });
  it('the current row has no Play Now; the ends cannot move past the ends', () => {
    expect(kinds(itemMenuEntries({ surface: 'queue', queue: { current: true, first: true, last: false } })))
      .toEqual(['moveDown', 'remove', '|', 'details']);
    expect(kinds(itemMenuEntries({ surface: 'queue', queue: { current: false, first: false, last: true } })))
      .toEqual(['playNow', 'moveUp', 'remove', '|', 'details']);
  });
});

describe('Put on display', () => {
  it('stands beside the favourite on every item menu for who may, reading too, and never on a queue row', () => {
    for (const [surface, kind] of [['row', 'leaf'], ['tile', 'collection'], ['detail', 'leaf'], ['tile', 'pages'], ['row', 'unplayable']]) {
      expect(kinds(itemMenuEntries({ surface, kind }))).not.toContain('putOnDisplay');
      const found = kinds(itemMenuEntries({ surface, kind, displayable: true }));
      expect(found[found.indexOf('favourite') + 1]).toBe('putOnDisplay');
    }
    expect(kinds(itemMenuEntries({ surface: 'queue', household: false, displayable: true, queue: {} }))).not.toContain('putOnDisplay');
  });
});
