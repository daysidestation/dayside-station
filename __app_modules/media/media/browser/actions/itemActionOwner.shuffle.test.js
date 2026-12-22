import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItemActionOwner } from './itemActionOwner.js';
import { createIdleSessionSnapshot } from '@shared-contracts/media/shapes.mjs';

const LESSON = { kind: 'course', unit: 'lesson', inOrder: true };
const SONG = { kind: 'music', unit: 'track', inOrder: false };
const rows = (terms) => terms.map((words, i) => ({ id: `plex:${i + 1}`, title: `Part ${i + 1}`, itemType: 'leaf', ...(words ? { terms: words } : {}) }));
const IN_ORDER = ['plex:1', 'plex:2', 'plex:3', 'plex:4'];

async function shuffled(terms, command = {}) {
  let current = createIdleSessionSnapshot({ sessionId: 's', ownerId: 'tv' });
  const owner = createItemActionOwner({
    targetId: 'tv', capture: () => current, revision: () => 1,
    fetchImpl: async () => ({ ok: true, json: async () => ({ items: rows(terms) }) }),
    apply: (next) => { current = next; return { ok: true }; },
  });
  const result = await owner.execute({
    kind: 'shuffle', clearRest: true, operationId: 'op', tappedAt: Date.now(),
    item: { contentId: 'plex:9', title: 'How to Listen', itemType: 'container' }, ...command,
  });
  expect(result.ok).toBe(true);
  return { ids: current.queue.items.map((item) => item.contentId), shuffle: current.config.shuffle };
}

describe('a shuffle of a work that plays in its own order', () => {
  // The shuffle always moves something, so an order kept is one the owner kept.
  beforeEach(() => { vi.spyOn(Math, 'random').mockReturnValue(0); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('keeps the order and turns shuffle off when every item is in order', async () => {
    expect(await shuffled([LESSON, LESSON, LESSON, LESSON])).toEqual({ ids: IN_ORDER, shuffle: false });
  });
  it('so does a list that came with the command', async () => {
    const collectionItems = rows([LESSON, LESSON, LESSON, LESSON]).map(({ id, ...row }) => ({ ...row, contentId: id }));
    expect(await shuffled([], { collectionItems })).toEqual({ ids: IN_ORDER, shuffle: false });
  });
  it.each([
    ['a mixed list', [LESSON, LESSON, SONG, LESSON]],
    ['one item without words', [LESSON, LESSON, null, LESSON]],
    ['one item whose words are unsure', [LESSON, { ...LESSON, unsure: true }, LESSON, LESSON]],
    ['items without words', [null, null, null, null]],
    ['music', [SONG, SONG, SONG, SONG]],
  ])('%s shuffles', async (_name, terms) => {
    const { ids, shuffle } = await shuffled(terms);
    expect(ids).not.toEqual(IN_ORDER);
    expect([...ids].sort()).toEqual(IN_ORDER);
    expect(shuffle).toBe(true);
  });
});
