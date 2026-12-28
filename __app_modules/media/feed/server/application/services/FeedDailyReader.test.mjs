import { describe, it, expect, vi } from 'vitest';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { feedStateKey, normalizeFeedItem } from '../../domain/feedItem.mjs';
import { FeedDailyReader } from './FeedDailyReader.mjs';

const now = Date.parse('2026-12-28T07:30:00Z');
const hour = 3600000;
const user = 'someone';
const story = (id, hours = 1, feedId = id) => ({
  id, feedId, title: 'Breaking ' + id, link: 'https://example.org/' + id,
  published: new Date(now - hour * hours), preview: 'excerpt', content: 'full body',
});
const many = n => Array.from({ length: n }, (_, i) => story('item' + i, i));
const ids = result => result.items.map(item => item.id);

function setup(rows, evaluate) {
  const data = { items: {}, sourcePreferences: {} };
  const history = new Map();
  const deps = {
    clock: { now: () => now }, timezone: () => 'America/Los_Angeles',
    scheduler: new NodeApplicationScheduler(), timeoutMs: 100, fetchTimeoutMs: 25,
    decisionGateway: evaluate ? { evaluate } : null,
    logger: { warn: vi.fn(), info: vi.fn() },
    feedItemStateStore: { load: () => data, update: vi.fn(async (_, fn) => fn(data)) },
    readingList: 'all', sourceType: 'reader',
    readerGateway: {
      getItems: vi.fn(async () => ({ items: rows })),
      getItemsByIds: vi.fn(async keys => rows.filter(row => keys.includes(row.id)).reverse()),
    },
    feedContentService: { resolveIconPath: (_, url) => 'icon-' + url },
    feedReaderService: { enrich: vi.fn(items => items) },
    feedHistoryStore: { findByStateKey: (_, key) => [...history.values()].find(item => item.stateKey === key) },
    feedStateService: {
      find: (_, id) => history.get(id),
      enrich: vi.fn((_, items, origin) => items.map(item => {
        const row = normalizeFeedItem(item, { nowMs: now, origin, state: data.items[item.stateKey] });
        history.set(item.id, row);
        return row;
      })),
    },
  };
  return { deps, data, daily: new FeedDailyReader(deps) };
}

describe('FeedDailyReader', () => {
  it('limits picks and writes to twelve, ignores repeats, and keeps read slots across refreshes and restarts', async () => {
    const rows = many(24);
    const { deps, daily, data } = setup(rows);
    expect(daily.remaining(user)).toBe(0);
    const [a, b] = await Promise.all([daily.getDaily(user), daily.getDaily(user)]);
    expect(ids(a)).toEqual(ids(b));
    expect(a).toMatchObject({ total: 12, nextCursor: null, daily: { limit: 12, date: '2026-12-27', leadId: a.items[0].id } });
    expect(deps.readerGateway.getItems).toHaveBeenCalledTimes(1);
    expect(deps.feedStateService.enrich).toHaveBeenCalledWith(user, expect.any(Array), 'reader');
    expect(deps.feedStateService.enrich.mock.calls[0][1]).toHaveLength(12);
    expect(deps.feedReaderService.enrich.mock.calls[0][0]).toHaveLength(12);
    expect(JSON.stringify(data.daily)).not.toMatch(/Breaking|excerpt|body|example.org/);
    data.items[a.items[0].stateKey] = { isRead: true };
    rows.unshift(story('incoming', 0));
    const restarted = new FeedDailyReader(deps);
    expect(restarted.remaining(user)).toBe(11);
    const refreshed = await restarted.getDaily(user);
    expect(deps.readerGateway.getItemsByIds).toHaveBeenCalledWith(ids(a), user);
    expect(ids(refreshed)).toEqual(ids(a).slice(1));
    expect(refreshed.daily).toEqual(a.daily);
    expect(refreshed.items[0].iconUrl).toBe('icon-' + refreshed.items[0].link);
    expect(deps.readerGateway.getItems).toHaveBeenCalledTimes(1);
    expect(deps.feedItemStateStore.update).toHaveBeenCalledTimes(1);
    deps.clock.now = () => now + hour;
    expect(restarted.remaining(user)).toBe(0);
    const tomorrow = await restarted.getDaily(user);
    expect(tomorrow.daily.date).toBe('2026-12-28');
    expect(ids(tomorrow).some(id => ids(a).includes(id))).toBe(false);
  });

  it('respects caps, deduplicates similar titles and canonical URLs, appends arrivals and preserves a sparse lead', async () => {
    const rows = [story('one', 1, 'a'), story('two', 2, 'a'), story('three', 3, 'a'),
      { ...story('alpha'), title: 'New spacecraft reaches orbit around Jupiter' },
      { ...story('beta'), title: 'New spacecraft reaches orbit around Jupiter today!' },
      { ...story('copy'), link: 'https://example.org/one?utm_source=copy' }];
    const { daily, deps } = setup(rows);
    const a = await daily.getDaily(user);
    expect(a.total).toBe(3);
    expect(a.items.filter(item => item.feedId === 'a')).toHaveLength(2);
    rows.unshift(story('arrival', 0));
    deps.readerGateway.getItemsByIds.mockRejectedValueOnce(new Error('offline'));
    const b = await daily.getDaily(user);
    expect(ids(b)).toEqual([...ids(a), 'arrival']);
    expect(b.daily.leadId).toBe(a.daily.leadId);
  });

  it('checks actual timestamps, read flags, overrides, mute and archive, and reaches beyond the first page for priority', async () => {
    const rows = [story('old', 72.1), story('muted'), story('read'), story('archive'),
      { ...story('remote'), isRead: true },
      { ...story('missing'), published: null }, story('future', -1)];
    const { daily, deps, data } = setup(rows);
    data.sourcePreferences = { 'reader:muted': 'mute', 'reader:favorite': 'more' };
    data.items[feedStateKey(rows[2])] = { isRead: true };
    data.items[feedStateKey(rows[3])] = { isArchived: true };
    deps.readerGateway.getItems.mockImplementation(async (stream, _, options) => {
      if (stream === 'favorite') return { items: [story('star', 167, 'favorite'), story('expired', 168.1, 'favorite')] };
      return options.continuation ? { items: [story('recent', 71.9)] } : { items: rows, continuation: 'page2' };
    });
    expect(ids(await daily.getDaily(user)).sort()).toEqual(['recent', 'star']);
    deps.clock.now = () => now + hour * 0.2;
    expect(daily.remaining(user)).toBe(1);
  });

  it('uses a bounded typed decision for news value, subject and lead, with only public excerpts', async () => {
    const evaluate = vi.fn(async ({ stories }, questions) => {
      const answers = {};
      for (const [key, item] of Object.entries(stories)) {
        answers['value_' + key] = { score: item.title.endsWith('13') ? 2 : 0 };
        answers['topic_' + key] = { choice: item.title.endsWith('14') ? 'science' : 'business' };
        if (item.title.endsWith('15')) answers.lead = { choice: key };
      }
      return { answers };
    });
    const { daily } = setup(many(60), evaluate);
    const a = await daily.getDaily(user);
    expect(evaluate).toHaveBeenCalledTimes(1);
    const [{ stories }, questions] = evaluate.mock.calls[0];
    expect(Object.keys(stories).length).toBeLessThanOrEqual(20);
    expect(Object.values(stories)[0]).toEqual({ title: expect.any(String), excerpt: 'excerpt' });
    expect(questions.lead.type).toBe('choice');
    expect(questions.value_s0.type).toBe('score');
    expect(questions.topic_s0.type).toBe('choice');
    expect(a.daily.leadId).toBe('item15');
    expect(ids(a)[0]).toBe('item15');
    expect(ids(a)).toEqual(expect.arrayContaining(['item13', 'item14']));
  });

  it('uses deterministic fallback on timeout and failure and prioritizes older starred stories', async () => {
    const rows = [...many(30), story('star', 150, 'priority')];
    const cases = [null, async () => { throw new Error('down'); }, () => new Promise(() => {})];
    const results = [];
    for (const judge of cases) {
      const { daily, data } = setup(rows, judge);
      data.sourcePreferences['reader:priority'] = 'more';
      results.push(ids(await daily.getDaily(user)));
    }
    expect(results[0]).toContain('star');
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it('keeps only two articles from a fifteen-story publication and does not replace external reads', async () => {
    const rows = many(15).map(item => ({ ...item, feedId: 'feed/1' }));
    const { daily, deps } = setup(rows, vi.fn(async () => ({ answers: {} })));
    const a = await daily.getDaily(user);
    expect(a.total).toBe(2);
    rows[0].isRead = true;
    rows.unshift(story('newest', 0, 'feed/1'));
    const b = await daily.getDaily(user);
    expect(ids(b)).toEqual(ids(a).slice(1));
    expect(b.daily.leadId).toBe(a.daily.leadId);
    expect(daily.remaining(user)).toBe(1);
    expect(deps.decisionGateway.evaluate).toHaveBeenCalledTimes(1);
  });

  it('admits exact age boundaries, excludes older saves and restored articles, and does not refill expired slots', async () => {
    const rows = [story('ordinary', 72), story('priority', 168, 'feed/1'),
      story('manual', 73), story('saved', 73)];
    const { daily, data, deps } = setup(rows);
    data.sourcePreferences['reader:feed/1'] = 'more';
    data.items[feedStateKey(rows[2])] = { unarchivedAt: new Date(now).toISOString() };
    data.items[feedStateKey(rows[3])] = { isSaved: true };
    const a = await daily.getDaily(user);
    expect(ids(a)).toEqual(['priority', 'ordinary']);
    deps.clock.now = () => now + 1;
    expect(daily.remaining(user)).toBe(0);
    expect((await daily.getDaily(user)).total).toBe(0);
    expect(data.daily.picks).toHaveLength(2);
  });

  it('separates users and local dates, with no I/O to the gateway or RSS service for badge requests', async () => {
    const { deps } = setup([], vi.fn(async () => ({ answers: {} })));
    const states = { east: {}, west: {} };
    deps.timezone = id => id === 'east' ? 'America/New_York' : 'America/Los_Angeles';
    deps.feedItemStateStore.load = id => states[id];
    deps.feedItemStateStore.update = async (id, mutate) => mutate(states[id]);
    deps.readerGateway.getItems.mockImplementation(async (_, id) => ({ items: [story(id)] }));
    const daily = new FeedDailyReader(deps);
    expect(daily.remaining('east')).toBe(0);
    expect(deps.readerGateway.getItems).not.toHaveBeenCalled();
    expect(deps.decisionGateway.evaluate).not.toHaveBeenCalled();
    const [east, west] = await Promise.all(['east', 'west'].map(id => daily.getDaily(id)));
    expect(east.daily).toMatchObject({ date: '2026-12-28', leadId: 'east' });
    expect(west.daily).toMatchObject({ date: '2026-12-27', leadId: 'west' });
    expect(states.east.daily.picks[0].id).toBe('east');
    expect(states.west.daily.picks[0].id).toBe('west');
  });

  it('promotes new subjects in fallback and ignores a story archived during ranking', async () => {
    const rows = many(14).map(item => ({ ...item, title: 'Market ' + item.id }));
    rows.push({ ...story('launch', 20), title: 'NASA reaches moon' });
    const { daily, data } = setup(rows, async () => {
      data.items[feedStateKey(rows[0])] = { isArchived: true };
      throw new Error('down');
    });
    const result = await daily.getDaily(user);
    expect(ids(result)).toContain('launch');
    expect(ids(result)).not.toContain('item0');
    expect(data.daily.picks.some(row => row.id === 'item0')).toBe(false);
  });

  it('releases simultaneous callers on a stalled first page and lets the next request retry', async () => {
    const { daily, deps } = setup([story('retry')], vi.fn(async () => ({ answers: {} })));
    deps.readerGateway.getItems.mockReturnValueOnce(new Promise(() => {}));
    const first = daily.getDaily(user);
    expect(daily.getDaily(user)).toBe(first);
    await expect(first).rejects.toThrow();
    expect(deps.readerGateway.getItems.mock.calls[0][2].signal.aborted).toBe(true);
    expect(deps.decisionGateway.evaluate).not.toHaveBeenCalled();
    expect(deps.feedItemStateStore.update).not.toHaveBeenCalled();
    expect(ids(await daily.getDaily(user))).toEqual(['retry']);
  }, 500);

  it('keeps earlier pages when a later page fails', async () => {
    const { daily, deps } = setup([]);
    deps.readerGateway.getItems.mockResolvedValueOnce({ items: many(3), continuation: 'more' })
      .mockRejectedValueOnce(new Error('offline'));
    expect((await daily.getDaily(user)).total).toBe(3);
  });

  it('keeps completed priority results on deadline without calling the model or accepting late arrivals', async () => {
    const { daily, deps, data } = setup([story('first')], vi.fn());
    data.sourcePreferences = { 'reader:quick': 'more', 'reader:slow': 'more' };
    let finish;
    deps.readerGateway.getItems.mockImplementation(async id => {
      if (id === 'slow') return new Promise(resolve => { finish = resolve; });
      return { items: [story(id)] };
    });
    const result = await daily.getDaily(user);
    expect(ids(result)).toEqual(['quick', 'all']);
    expect(deps.readerGateway.getItems.mock.calls[2][2].signal.aborted).toBe(true);
    finish({ items: [story('late')] });
    await Promise.resolve();
    expect(deps.decisionGateway.evaluate).not.toHaveBeenCalled();
    expect(data.daily.picks.map(pick => pick.id)).toEqual(ids(result));
  }, 500);
});
