import { describe, expect, it, vi } from 'vitest';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';
import { unopened } from '../../domain/queries/unopened.mjs';
import { OpenTitles } from './OpenTitles.mjs';

const title = (id, more) => unopened({ id, title: id, art: { url: null }, ...more });
const photo = { id: 'photos:1' };
const ids = (items) => items.map(({ id }) => id);

function opener(more = {}) {
  const next = vi.fn(async (id) => {
    if (id.endsWith('slow')) return new Promise(() => {});
    if (id.endsWith('broken')) throw new Error('A title that nobody should read');
    return id.endsWith('none') ? null : { id: `${id}-next`, metadata: { type: 'episode' } };
  });
  const logger = { warn: vi.fn(), debug: vi.fn() };
  return { next, logger, titles: new OpenTitles({ next, deadline: new NodePromiseDeadline(), logger, ...more }) };
}

describe('opening the titles of a queue', () => {
  it('puts what plays in the place of each, and leaves out what plays nothing', async () => {
    const { titles, next } = opener();
    const { items, opened, left } = await titles.open([title('a:1'), photo, title('a:none'), title('b:2')], { opening: ['query:q'] });
    expect(ids(items)).toEqual(['a:1-next', 'photos:1', 'b:2-next']);
    expect(items[1]).toBe(photo);
    expect(ids([...opened])).toEqual(['a:1-next', 'b:2-next']);
    expect(left).toBe(0);
    expect(next).toHaveBeenCalledWith('a:1', { opening: ['query:q'], withinMs: Infinity });
  });

  it('opens no more than are wanted: a next one only for one that plays nothing', async () => {
    const { titles, next } = opener();
    const { items, rest } = await titles.open([title('a:none'), title('a:1'), title('a:2'), title('a:3')], { want: 1 });
    expect(ids(items)).toEqual(['a:1-next']);
    expect(ids(rest)).toEqual(['a:2', 'a:3']);
    expect(next.mock.calls.map(([id]) => id)).toEqual(['a:none', 'a:1']);
  });

  it('what there is no time for is left out and counted, one source apart from another; the log names no title', async () => {
    const { titles, logger } = opener();
    const { items, left } = await titles.open([title('a:slow'), title('b:1'), title('b:broken')], { withinMs: 40 });
    expect(ids(items)).toEqual(['b:1-next']);
    expect(left).toBe(1);
    expect(logger.warn.mock.calls).toEqual([['content.query.titles_not_opened', { titles: 3, opened: 1, left: 1, failed: 1 }]]);
    expect(JSON.stringify([logger.warn.mock.calls, logger.debug.mock.calls])).not.toMatch(/nobody should read|b:broken|a:slow/);
  });

  it('counts from when whoever asks began to wait', async () => {
    let time = 1000;
    const run = vi.fn((work) => work);
    const { titles, next } = opener({ clock: () => time, deadline: { run } });
    const since = titles.now();
    time += 6000;
    await titles.open([title('a:1')], { since, withinMs: 9000 });
    expect(run.mock.calls[0][1].timeoutMs).toBe(3000);
    // A list that is opened knows how long it has.
    expect(next.mock.calls[0][1].withinMs).toBe(3000);
  });

  it('has no limit of its own', async () => {
    const run = vi.fn((work) => work);
    expect(ids((await opener({ deadline: { run } }).titles.open([title('a:1')])).items)).toEqual(['a:1-next']);
    expect(run).not.toHaveBeenCalled();
  });

  it('for a player that opens titles itself, one that did not open stays in its place', async () => {
    const { titles } = opener();
    const { items } = await titles.open([title('a:broken'), title('a:none'), title('a:1')], { keep: true });
    expect(ids(items)).toEqual(['a:broken', 'a:1-next']);
  });

  it('what the asker cannot use is as nothing; the name of a list, and of the title, stay on it', async () => {
    const { titles } = opener();
    const listed = title('a:1');
    listed.metadata.listId = 'evening';
    const { items } = await titles.open([listed, title('b:1')], { use: (item) => (item.id === 'b:1-next' ? null : item) });
    expect(items).toEqual([{ id: 'a:1-next', openedFrom: 'a:1', metadata: { type: 'episode', listId: 'evening' } }]);
  });

  it('the first that plays, and which it was', async () => {
    const { titles, next } = opener();
    const all = [title('a:none'), title('a:1'), title('a:2')];
    expect(await titles.first(all)).toEqual({ item: expect.objectContaining({ id: 'a:1-next' }), of: all[1], unread: false });
    expect(next).toHaveBeenCalledTimes(2);
    expect(await titles.first([title('a:none')])).toEqual({ item: null, unread: false });
    // Out of time: no time for the rest either.
    expect(await titles.first([title('a:slow'), title('a:1')], { withinMs: 20 })).toEqual({ item: null, unread: true });
  });

  it('tells "nothing plays" from "could not be read", and goes on past what could not', async () => {
    const { titles } = opener();
    expect(await titles.first([title('a:broken'), title('a:none')])).toEqual({ item: null, unread: true });
    expect(await titles.first([title('a:broken'), title('a:1')])).toMatchObject({ item: { id: 'a:1-next' } });
  });
});
