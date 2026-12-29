import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItemActionOwner } from './itemActionOwner.js';
import { createIdleSessionSnapshot } from '@shared-contracts/media/shapes.mjs';
import { decodeItemAction } from '@shared-contracts/media/item-action.mjs';
import { resultToQueueInput } from '../search/resultToQueueInput.js';
import { toItem } from '../household/householdModel.js';

const LESSON = { kind: 'course', unit: 'lesson', inOrder: true };
const TALK = { kind: 'talks', unit: 'talk', inOrder: true };
const POEM = { kind: 'poems', unit: 'poem', inOrder: true };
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

  // Every way a list reaches the owner: a page header (the info answer), a row (the list
  // answer), a household tile, and the wire to a screen.
  const HEADER = (id, type) => ({ id, type, title: 'Talks to keep', metadata: { type } });
  const ROW = (id, type) => ({ id, title: 'Talks to keep', metadata: { type } });
  const TILE = (id, type) => toItem({ contentId: id, type, kind: 'collection', title: 'Talks to keep' });
  const sent = (item) => ({ ...resultToQueueInput(item), itemType: 'container' });
  const wired = (item) => decodeItemAction(JSON.stringify({ kind: 'shuffle', operationId: 'op', tappedAt: 1, item })).item;
  it.each([['header', HEADER], ['row', ROW], ['tile', TILE]])('a list someone made of in-order items shuffles, from its %s', async (_from, build) => {
    for (const type of ['playlist', 'collection']) {
      const item = sent(build('plex:9', type));
      for (const reached of [item, wired(item)]) {
        const { ids, shuffle } = await shuffled([TALK, TALK, TALK, TALK], { item: reached });
        expect(ids).not.toEqual(IN_ORDER);
        expect([...ids].sort()).toEqual(IN_ORDER);
        expect(shuffle).toBe(true);
      }
    }
  });
  it.each([
    ['a course', 'plex:9', 'season', LESSON],
    ['a book', 'plex:9', 'album', { kind: 'book', unit: 'chapter', inOrder: true }],
    ['a poem collection', 'text:poem/hearth', 'series', POEM],
    ['a level of the text library', 'text:talk/conf', 'collection', TALK],
  ])('%s keeps its order', async (_name, id, type, words) => {
    for (const build of [HEADER, ROW, TILE]) {
      expect(await shuffled([words, words, words, words], { item: sent(build(id, type)) })).toEqual({ ids: IN_ORDER, shuffle: false });
    }
  });
});
