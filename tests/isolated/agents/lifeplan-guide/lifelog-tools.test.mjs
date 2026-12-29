import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LifelogToolFactory } from "../../../../__app_modules/personal/life/server/application/agents/lifeplan-guide/tools/LifelogToolFactory.mjs";
import { userIdInjector } from "../../../../__capabilities/agent-runtime/server/application/framework/decorators/UserIdInjector.mjs";

describe('LifelogToolFactory', () => {
  let factory, tools;

  beforeEach(() => {
    factory = new LifelogToolFactory({
      aggregator: {
        aggregateRange: async () => ({
          days: { '2025-06-01': { sources: { strava: [] }, categories: {} } },
          _meta: { dayCount: 1, availableSources: ['strava', 'calendar'] },
        }),
        getAvailableSources: () => ['strava', 'calendar', 'todoist'],
      },
      metricsStore: {
        getLatest: () => ({ date: '2025-06-01', allocation: {} }),
      },
      driftService: {
        getLatestSnapshot: () => ({ correlation: 0.8, status: 'aligned' }),
      },
    });
    tools = factory.createTools();
  });

  it('creates 4 tools', () => {
    expect(tools).toHaveLength(4);
    const names = tools.map(t => t.name);
    expect(names).toContain('query_lifelog_range');
    expect(names).toContain('get_available_sources');
    expect(names).toContain('get_metrics_snapshot');
    expect(names).toContain('get_value_allocation');
  });

  it('query_lifelog_range returns structured data', async () => {
    const tool = tools.find(t => t.name === 'query_lifelog_range');
    const result = await tool.execute({ userId: 'test', start: '2025-06-01', end: '2025-06-01' });
    expect(result.days).toBeDefined();
    expect(result._meta.dayCount).toBe(1);
  });

  it('get_available_sources returns source list', async () => {
    const tool = tools.find(t => t.name === 'get_available_sources');
    const result = await tool.execute({});
    expect(result.sources).toContain('strava');
  });

  it('get_value_allocation returns drift data', async () => {
    const tool = tools.find(t => t.name === 'get_value_allocation');
    const result = await tool.execute({ userId: 'test' });
    expect(result.correlation).toBe(0.8);
  });
});

describe('query_lifelog_range failures (J14-D)', () => {
  const make = (aggregateRange = vi.fn(async () => ({ days: {}, _meta: { dayCount: 1, availableSources: [] } }))) => {
    const tool = new LifelogToolFactory({ aggregator: { aggregateRange } }).createTools()
      .find((t) => t.name === 'query_lifelog_range');
    return { tool, aggregateRange };
  };
  const range = { start: '2025-06-01', end: '2025-06-02' };

  it('refuses reversed dates without querying', async () => {
    const { tool, aggregateRange } = make();
    const result = await tool.execute({ userId: 'member', start: '2025-06-02', end: '2025-06-01' });
    expect(result).toEqual({ failure: 'reversed_range', error: expect.any(String) });
    expect(aggregateRange).not.toHaveBeenCalled();
  });

  it.each([
    ['2025-02-30', '2025-03-01'], ['2025-06-01', 'yesterday'], ['2025-6-1', '2025-06-02'],
    ['2025-06-01T00:00:00Z', '2025-06-02'], [null, '2025-06-02'], ['2025-06-01', undefined], ['', ''],
  ])('refuses %s to %s as invalid dates without querying', async (start, end) => {
    const { tool, aggregateRange } = make();
    expect(await tool.execute({ userId: 'member', start, end })).toEqual({ failure: 'invalid_date', error: expect.any(String) });
    expect(aggregateRange).not.toHaveBeenCalled();
  });

  it('a thrown query is a failure, and a day with nothing logged is not', async () => {
    const broken = make(vi.fn(async () => { throw new Error('disk offline'); }));
    expect(await broken.tool.execute({ userId: 'member', ...range })).toEqual({ failure: 'query_failed', error: 'disk offline' });
    const empty = await make().tool.execute({ userId: 'member', ...range });
    expect(empty.days).toEqual({});
    expect(empty).not.toHaveProperty('failure');
    expect(empty).not.toHaveProperty('error');
  });

  it.each([undefined, null, ''])('refuses a missing person (%s)', async (userId) => {
    const { tool, aggregateRange } = make();
    expect(await tool.execute({ userId, ...range })).toMatchObject({ failure: 'missing_user' });
    expect(aggregateRange).not.toHaveBeenCalled();
  });

  it('reads the signed-in person whatever the model asks for, and ignores extra keys', async () => {
    const { tool, aggregateRange } = make();
    await userIdInjector(tool, { userId: 'member' }).execute({ userId: 'other', scope: 'all', ...range });
    expect(aggregateRange).toHaveBeenCalledWith('member', '2025-06-01', '2025-06-02');
  });

  it('a person named only by the model is refused', async () => {
    const { tool, aggregateRange } = make();
    expect(await userIdInjector(tool, { userId: null }).execute({ userId: 'other', ...range })).toMatchObject({ failure: 'missing_user' });
    expect(aggregateRange).not.toHaveBeenCalled();
  });
});
