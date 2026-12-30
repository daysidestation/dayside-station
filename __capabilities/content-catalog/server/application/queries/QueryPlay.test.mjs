import { describe, it, expect, vi } from 'vitest';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';
import { PLAY_MS, QueryPlay } from './QueryPlay.mjs';
import { createTitleSources } from './titleSources.mjs';
import { cardNode, groupNode, titleNode } from '../../domain/queries/nodes.mjs';

const moment = { now: new Date('2026-12-30T20:00:00Z'), timeZone: 'America/Los_Angeles' };
const t = (id, more = {}) => titleNode({ id, art: { url: null, shape: 'wide' }, ...more });
const deadline = { run: (work) => work };
const EPISODES = { 'plex:3': ['plex:31', 'plex:32'], 'plex:1': ['plex:1'], 'plex:down': [] };
const contentCatalog = {
  resolveSource: (source, localId) => (source === 'app' ? null : { source, localId }),
  resolvePlayables: vi.fn(async ({ source, localId }) => {
    if (source === 'books') return null;
    if (localId === 'broken') throw new Error('down');
    if (localId === 'slow') return new Promise(() => {});
    return EPISODES[`${source}:${localId}`].map((id) => ({ id }));
  }),
};
const result = (nodes, more = {}) => ({ query: { id: 'q', title: 'Q' }, nodes, ordered: false, pending: false, failed: [], ...more });
const playing = (answered, more = {}) => {
  const answers = { answer: vi.fn(async () => answered) };
  return { answers, play: new QueryPlay({ answers, contentCatalog, deadline, logger: {}, ...more }) };
};
const ids = ({ items }) => items.map(({ id }) => id);

describe('a query for a player', () => {
  it('opens titles in their places, shows cards as slides, and lays groups flat', async () => {
    const photo = { id: 'photos:1' };
    const slide = { id: 'titlecard:q:0' };
    const { play } = playing(result([
      cardNode({ id: slide.id, role: 'opening', content: {}, play: slide }), t('plex:3'), groupNode({ id: 'g', nodes: [t('photos:1', { play: photo }), t('plex:1')] }),
    ], { audio: { queue: ['plex:9'] }, ordered: true }));
    const opened = await play.play('q', moment);
    expect(opened).toEqual({
      query: { id: 'q', title: 'Q' }, items: [slide, { id: 'plex:31' }, { id: 'plex:32' }, photo, { id: 'plex:1' }],
      audio: { queue: ['plex:9'] }, ordered: true, pending: false, failed: [], unplayable: [],
    });
    expect(opened.items[3]).toBe(photo);
  });

  it('with a rule, one part of each title, and nothing else of it is opened', async () => {
    const { play } = playing(result([t('plex:3'), t('plex:1'), t('plex:none')]));
    const next = vi.fn(async (id) => (id === 'plex:none' ? null : { id: `${id}-next` }));
    contentCatalog.resolvePlayables.mockClear();
    const opened = await play.play('q', moment, { next });
    expect(ids(opened)).toEqual(['plex:3-next', 'plex:1-next']);
    expect(opened.failed).toEqual([{ type: 'open', id: 'plex:none', source: 'plex', reason: 'empty' }]);
    expect(contentCatalog.resolvePlayables).not.toHaveBeenCalled();
  });

  it('names what could not be read or opened, what opened to nothing, and what plays nothing', async () => {
    const before = { type: 'list', id: 'menu:x', source: 'list', reason: 'timeout' };
    const { play } = playing(result([t('plex:broken'), t('app:clock'), t('books:1'), t('plex:down'), t('plex:1')], { failed: [before], pending: true }));
    expect(await play.play('q', moment)).toMatchObject({
      items: [{ id: 'plex:1' }], unplayable: ['app:clock', 'books:1'], pending: true,
      failed: [before, { id: 'plex:broken', reason: 'unreachable' }, { id: 'plex:down', reason: 'empty' }],
    });
  });

  it('is null when there is no such query', async () => {
    expect(await playing(null).play.play('q', moment)).toBeNull();
  });

  it('has one time limit for reading, checking and opening', async () => {
    let time = 1000;
    const run = vi.fn((work) => work);
    const { answers, play } = playing(result([t('plex:1')]), { clock: () => time, deadline: { run } });
    answers.answer.mockImplementation(async () => { time += 7000; return result([t('plex:1')]); });
    await play.play('q', moment);
    expect(PLAY_MS).toBe(9000);
    expect(answers.answer.mock.calls[0][3]).toEqual({ limits: { buildMs: 6000, readMs: 6000, factsMs: 6000, until: 1000 + 7500 } });
    expect(run).toHaveBeenCalledWith(expect.anything(), { timeoutMs: 2000, message: 'no answer in time' });
    await play.play('q', moment, { withinMs: 3000 });
    expect(answers.answer.mock.calls[1][3].limits.buildMs).toBe(2000);
  });

  it('what is late is let go, and the rest plays', async () => {
    const { play } = playing(result([t('plex:slow'), t('plex:1')]), { deadline: new NodePromiseDeadline() });
    const opened = await play.play('q', moment, { withinMs: 60 });
    expect(ids(opened)).toEqual(['plex:1']);
    expect(opened.failed).toEqual([{ type: 'open', id: 'plex:slow', source: 'plex', reason: 'timeout' }]);
  });
});

it('a line that names one title of a source gives its title unopened', async () => {
  const resolvePlayables = vi.fn();
  const findItem = vi.fn(async (_resolution, id) => (id === 'plex:3' ? { presence: 'found', item: { id, title: 'A series', metadata: { type: 'show' } } } : { presence: 'missing' }));
  const { named } = createTitleSources({ contentCatalog: { ...contentCatalog, findItem, resolvePlayables }, factsOf: () => ({}) });
  const read = async (_source, work) => ({ value: await work() });
  const find = (contentId) => named.find({ kind: 'plex', line: { contentId } }, moment, { read });
  const { nodes, until } = await find('plex:3');
  expect(nodes).toMatchObject([{ id: 'plex:3', title: 'A series', type: 'show' }]);
  expect(nodes[0].play).toBeUndefined();
  expect(until).toBeUndefined();
  expect(resolvePlayables).not.toHaveBeenCalled();
  expect(await find('plex:9')).toMatchObject({ nodes: [], missing: ['plex:9'] });
  expect(await find('films:1')).toMatchObject({ nodes: [] });
});
