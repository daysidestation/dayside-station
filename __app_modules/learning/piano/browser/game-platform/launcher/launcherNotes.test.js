import { describe, it, expect } from 'vitest';
import { LAUNCHER_NOTES, buildLauncherSlots, slotForNote } from './launcherNotes.js';
import { getLauncherGames } from '../../gameRegistry.js';

const game = (id, status = 'released') => ({ id, label: id.toUpperCase(), icon: `game-${id}`, status });

describe('LAUNCHER_NOTES', () => {
  it('is the ten white keys from middle C to E5', () => {
    expect(LAUNCHER_NOTES).toEqual([60, 62, 64, 65, 67, 69, 71, 72, 74, 76]);
  });
});

describe('buildLauncherSlots', () => {
  it('binds released games to notes in registry order, starting at middle C', () => {
    const { slots } = buildLauncherSlots([game('a'), game('b'), game('c')]);
    expect(slots.map(s => s.gameId)).toEqual(['a', 'b', 'c']);
    expect(slots.map(s => s.note)).toEqual([60, 62, 64]);
    expect(slots.map(s => s.noteName)).toEqual(['C4', 'D4', 'E4']);
  });

  it('omits games that are not released, and does not leave a gap in the notes', () => {
    const { slots } = buildLauncherSlots([game('a'), game('b', 'preview'), game('c')]);
    expect(slots.map(s => s.gameId)).toEqual(['a', 'c']);
    expect(slots.map(s => s.note)).toEqual([60, 62]);
  });

  it('carries the label and icon through for rendering', () => {
    const { slots } = buildLauncherSlots([game('tetris')]);
    expect(slots[0]).toMatchObject({ label: 'TETRIS', icon: 'game-tetris' });
  });

  it('marks which keys have a black key after them, from the note math', () => {
    const { slots } = buildLauncherSlots(Array.from({ length: 10 }, (_, i) => game(`g${i}`)));
    // C D E F G A B C D E -> sharps after C, D, F, G, A, C, D. None after E or B.
    expect(slots.map(s => s.sharpAfter))
      .toEqual([true, true, false, true, true, true, false, true, true, false]);
  });

  it('never marks a sharp after the LAST tile, however many games there are', () => {
    // The eight-released case is today's registry: the row ends on C5, and a
    // C#5 stub there would hang off the right edge pointing at no next tile.
    const eight = buildLauncherSlots(Array.from({ length: 8 }, (_, i) => game(`g${i}`))).slots;
    expect(eight.at(-1).noteName).toBe('C5');
    expect(eight.at(-1).sharpAfter).toBe(false);

    for (const n of [1, 2, 5, 8, 9, 10]) {
      const { slots } = buildLauncherSlots(Array.from({ length: n }, (_, i) => game(`g${i}`)));
      expect(slots.at(-1).sharpAfter).toBe(false);
    }
  });

  it('counts overflow among the released games only', () => {
    // An unreleased game neither consumes a key nor counts as dropped.
    const games = [game('p', 'preview'), ...Array.from({ length: 11 }, (_, i) => game(`g${i}`))];
    const { slots, dropped } = buildLauncherSlots(games);
    expect(slots).toHaveLength(10);
    expect(slots.map(s => s.gameId)).not.toContain('p');
    expect(dropped).toEqual(['g10']);
  });

  it('falls back to the id and a generic icon when a game supplies neither', () => {
    const { slots } = buildLauncherSlots([{ id: 'bare', status: 'released' }]);
    expect(slots[0]).toMatchObject({ label: 'bare', icon: 'game' });
  });

  it('drops null entries rather than throwing on them', () => {
    const { slots } = buildLauncherSlots([game('a'), null, undefined, game('b')]);
    expect(slots.map(s => s.gameId)).toEqual(['a', 'b']);
  });

  it('binds ten released games, the tenth on E5', () => {
    const { slots, dropped } = buildLauncherSlots(Array.from({ length: 10 }, (_, i) => game(`g${i}`)));
    expect(slots).toHaveLength(10);
    expect(dropped).toEqual([]);
    expect(slots.at(-1)).toMatchObject({ gameId: 'g9', note: 76, noteName: 'E5' });
  });

  it('drops games past the tenth and reports them rather than truncating silently', () => {
    const { slots, dropped } = buildLauncherSlots(
      Array.from({ length: 12 }, (_, i) => game(`g${i}`))
    );
    expect(slots).toHaveLength(10);
    expect(dropped).toEqual(['g10', 'g11']);
  });

  it('handles an empty registry without throwing', () => {
    expect(buildLauncherSlots([])).toEqual({ slots: [], dropped: [] });
    expect(buildLauncherSlots(null)).toEqual({ slots: [], dropped: [] });
  });
});

describe('the registry on the launcher', () => {
  it('binds every released game, ten of them, with 2048 on E5', () => {
    const { slots, dropped } = buildLauncherSlots(getLauncherGames());
    expect(dropped).toEqual([]);
    expect(slots).toHaveLength(10);
    expect(slots.at(-1)).toMatchObject({ gameId: 'tiles-2048', note: 76, noteName: 'E5' });
  });
});

describe('slotForNote', () => {
  const { slots } = buildLauncherSlots([game('a'), game('b')]);

  it('finds the slot bound to a note', () => {
    expect(slotForNote(slots, 62)?.gameId).toBe('b');
  });

  it('returns null when there are no slots yet', () => {
    // The hook calls this before slots are built on the first render.
    expect(slotForNote(null, 60)).toBeNull();
    expect(slotForNote(undefined, 60)).toBeNull();
    expect(slotForNote([], 60)).toBeNull();
  });

  it('returns null for a note no slot is bound to', () => {
    expect(slotForNote(slots, 61)).toBeNull();  // C#4 — a black key
    expect(slotForNote(slots, 64)).toBeNull();  // E4 — in range, but only 2 slots exist
    expect(slotForNote(slots, 21)).toBeNull();  // a combo key
  });
});
