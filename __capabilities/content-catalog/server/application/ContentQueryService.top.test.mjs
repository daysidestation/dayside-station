import { describe, it, expect, vi } from 'vitest';
import { ContentQueryService } from './ContentQueryService.mjs';
import { SearchIntentJudge } from './services/SearchIntentJudge.mjs';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';

const logger = { info() {}, warn() {}, debug() {}, error() {} };
const later = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
const film = { id: 'plex:1', source: 'plex', title: 'Space Film', metadata: { type: 'movie' } };
const show = { id: 'plex:2', source: 'plex', title: 'Space Show', metadata: { type: 'movie' } };
const late = { id: 'abs:3', source: 'abs', title: 'Space', metadata: { type: 'book' } };

async function run({ plexMs = 0, absMs = 60, topWaitMs = 1000, intentJudge = null, plex = [film, show] } = {}) {
  const contentCatalog = {
    search: (source) => (source === 'plex' ? later(plexMs, { items: plex }) : later(absMs, { items: [late] })),
    sourcesFor: () => ['plex', 'abs'],
    hasSource: () => true,
    searchCapabilities: () => ({ canonical: ['text'], specific: [] }),
    queryMappings: () => ({}),
    parseDirectReference: () => null,
  };
  const service = new ContentQueryService({ contentCatalog, logger, deadline: new NodePromiseDeadline(), intentJudge, topWaitMs });
  const events = [];
  for await (const event of service.searchStream({ text: 'space' })) events.push(event);
  return events;
}
const judgeWith = (evaluate, options = {}) => new SearchIntentJudge({
  decisionGateway: { isConfigured: () => true, evaluate }, deadline: new NodePromiseDeadline(), logger, ...options,
});
const preferShow = async (state) => ({
  answers: {
    kind: { probabilities: { watch: 1 } },
    ...Object.fromEntries(Object.entries(state.candidates).map(([k, c]) => [k, { score: c.title === 'Space Show' ? 3 : 0 }])),
  },
});

describe('the top event', () => {
  it('is sent once, when the library has answered, before slower sources', async () => {
    const events = await run();
    expect(events.filter(({ event }) => event === 'top')).toHaveLength(1);
    const kinds = events.map(({ event, source }) => source ?? event);
    expect(kinds.indexOf('top')).toBe(kinds.indexOf('plex') + 1);
    expect(kinds.indexOf('top')).toBeLessThan(kinds.indexOf('abs'));
  });

  it('does not wait for a library that is slow', async () => {
    const kinds = (await run({ plexMs: 200, absMs: 0, topWaitMs: 40 })).map(({ event, source }) => source ?? event);
    expect(kinds.indexOf('top')).toBeLessThan(kinds.indexOf('plex'));
  });

  it('is sent at the end when only a slower source had results', async () => {
    const events = await run({ plex: [] });
    expect(events.find(({ event }) => event === 'top').items.map(({ id }) => id)).toEqual(['abs:3']);
  });

  it("applies the judge's order", async () => {
    const top = (await run({ intentJudge: judgeWith(preferShow) })).find(({ event }) => event === 'top');
    expect(top.items[0]).toMatchObject({ id: 'plex:2', line: 'Film' });
  });

  it('keeps the rules when the judge fails or is late, and uses a late answer next time', async () => {
    const failed = await run({ intentJudge: judgeWith(async () => { throw new Error('down'); }) });
    expect(failed.find(({ event }) => event === 'top').items[0].id).toBe('plex:1');
    const evaluate = vi.fn(async (state) => later(80, await preferShow(state)));
    const slow = judgeWith(evaluate, { timeoutMs: 10 });
    expect((await run({ intentJudge: slow, absMs: 150 })).find(({ event }) => event === 'top').items[0].id).toBe('plex:1');
    expect((await run({ intentJudge: slow })).find(({ event }) => event === 'top').items[0].id).toBe('plex:2');
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it('never sends folders, photos or games to the judge, and does not ask when switched off', async () => {
    const evaluate = vi.fn(preferShow);
    const photo = { id: 'immich:1', source: 'immich', title: 'Space Party', metadata: { type: 'album' } };
    await run({ plex: [film, show, photo], intentJudge: judgeWith(evaluate) });
    expect(JSON.stringify(evaluate.mock.calls[0][0])).not.toContain('Party');
    await run({ intentJudge: judgeWith(evaluate, { enabled: () => false }) });
    expect(evaluate).toHaveBeenCalledTimes(1);
  });
});
