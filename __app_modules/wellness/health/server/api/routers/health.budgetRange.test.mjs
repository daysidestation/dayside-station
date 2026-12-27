import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHealthRouter } from "./health.mjs";

// GET /budget/range is envelope mapping over BudgetService.getBudgetRange
// (whose rules are pinned in BudgetService.test.mjs). What the ROUTE owns:
//   - a malformed/oversized range is the caller's fault -> 400 with its code,
//   - unset goals -> 409 (same as GET /budget), and
//   - a range containing an uncomputable DAY is a 200 whose array carries the
//     gap. That last one is the whole point: a 500 because one day predates
//     the weight history would make the week strip unusable.

function typedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function makeApp(getBudgetRange, personal) {
  const budgetService = {
    getGoals: vi.fn(async () => ({})),
    setGoals: vi.fn(async (_u, g) => g),
    getBudget: vi.fn(async () => ({})),
    getBudgetRange: vi.fn(getBudgetRange),
    getBudgetTimeline: vi.fn(),
  };
  const router = createHealthRouter({
    healthOperations: { defaultUsername: () => 'testuser', currentDate: () => '2026-09-02' },
    budgetService,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.personal = personal; next(); });
  app.use('/api/v1/health', router);
  return { app, budgetService };
}

describe('GET /budget/range', () => {
  it('returns the days array, gaps included, as a 200', async () => {
    const days = [
      { date: '2026-08-30', error: 'NO_WEIGHT_DATA' },
      { date: '2026-08-31', budget: 1962, food: 500, exercise: 0, remaining: 1462, status: 'under', macros: { protein: 30 } },
    ];
    const { app, budgetService } = makeApp(async () => days);
    const res = await request(app).get('/api/v1/health/budget/range?from=2026-08-30&to=2026-08-31');
    expect(res.status).toBe(200);
    expect(res.body.days).toEqual(days);
    expect(budgetService.getBudgetRange).toHaveBeenCalledWith('testuser', '2026-08-30', '2026-08-31');
  });

  it('does not get swallowed by GET /budget — the two are distinct routes', async () => {
    const { app, budgetService } = makeApp(async () => []);
    const res = await request(app).get('/api/v1/health/budget/range?from=2026-09-01&to=2026-09-01');
    expect(res.status).toBe(200);
    expect(budgetService.getBudgetRange).toHaveBeenCalled();
    expect(budgetService.getBudget).not.toHaveBeenCalled();
  });

  it('maps RANGE_INVALID to 400 with the code, not a 500', async () => {
    const { app } = makeApp(async () => { throw typedError('RANGE_INVALID: range is 152 days; the maximum is 62', 'RANGE_INVALID'); });
    const res = await request(app).get('/api/v1/health/budget/range?from=2026-01-01&to=2026-06-01');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RANGE_INVALID');
  });

  it('maps GOALS_NOT_CONFIGURED to 409, matching GET /budget', async () => {
    const { app } = makeApp(async () => { throw typedError('GOALS_NOT_CONFIGURED: set goals first', 'GOALS_NOT_CONFIGURED'); });
    const res = await request(app).get('/api/v1/health/budget/range?from=2026-09-01&to=2026-09-01');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('GOALS_NOT_CONFIGURED');
  });

  it('an unexpected failure is still a 500', async () => {
    const { app } = makeApp(async () => { throw new Error('disk on fire'); });
    const res = await request(app).get('/api/v1/health/budget/range?from=2026-09-01&to=2026-09-01');
    expect(res.status).toBe(500);
  });

  it('forwards missing query params to the service so ONE place owns validation', async () => {
    const { app, budgetService } = makeApp(async () => { throw typedError('RANGE_INVALID: from and to must be YYYY-MM-DD dates', 'RANGE_INVALID'); });
    const res = await request(app).get('/api/v1/health/budget/range');
    expect(res.status).toBe(400);
    expect(budgetService.getBudgetRange).toHaveBeenCalledWith('testuser', undefined, undefined);
  });
});

describe('GET /budget/range?view=timeline', () => {
  const url = '/api/v1/health/budget/range?view=timeline';
  it('uses the personal storage key and server date regardless of userId', async () => {
    const { app, budgetService } = makeApp(undefined, { storageKey: 'member' });
    const timeline = { through: '2026-09-02', days: [] };
    budgetService.getBudgetTimeline.mockResolvedValue(timeline);
    const res = await request(app).get(url + '&userId=other').expect(200);
    expect(res.body).toEqual(timeline);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(budgetService.getBudgetTimeline).toHaveBeenCalledWith('member', timeline.through);
    expect(budgetService.getBudgetRange).not.toHaveBeenCalled();
  });

  it.each(['from', 'to', 'through'])('rejects a client %s bound', async key => {
    const { app, budgetService } = makeApp();
    const res = await request(app).get(url + '&' + key + '=2026-09-02').expect(400);
    expect(res.body.code).toBe('RANGE_INVALID');
    expect(budgetService.getBudgetTimeline).not.toHaveBeenCalled();
  });

  it('preserves the unset goals conflict', async () => {
    const { app, budgetService } = makeApp();
    budgetService.getBudgetTimeline.mockRejectedValue(typedError('set goals first', 'GOALS_NOT_CONFIGURED'));
    const res = await request(app).get(url).expect(409);
    expect(res.body.code).toBe('GOALS_NOT_CONFIGURED');
  });
});

it('keeps dated weight and longitudinal data on their original endpoints', async () => {
  const weight = { '2011-09-02': { lbs_adjusted_average: 200 } };
  const longitudinal = { daily: [{ date: '2011-09-02' }], weekly: [] };
  const app = express();
  app.use('/api/v1/health', createHealthRouter({
    healthOperations: { defaultUsername: () => 'member', readWeight: async () => weight },
    longitudinalService: { aggregate: async () => longitudinal },
  }));
  await request(app).get('/api/v1/health/weight').expect(200, weight);
  await request(app).get('/api/v1/health/longitudinal').expect(200, longitudinal);
});

it('routes the weight timeline to the member and rejects impossible dates', async () => {
  const readWeightTimeline = vi.fn(async () => ({ archive: [], recent: {} }));
  const app = express();
  app.use('/api/v1/health', createHealthRouter({
    healthOperations: { defaultUsername: () => 'member', currentDate: () => '2026-12-26', readWeightTimeline },
  }));
  const url = '/api/v1/health/weight?view=timeline';
  await request(app).get(url + '&through=2024-03-01&from=2002-12-31').expect(200);
  expect(readWeightTimeline).toHaveBeenCalledWith('member', { through: '2024-03-01', from: '2002-12-31' });
  await request(app).get(url + '&through=2024-02-31').expect(400);
  expect(readWeightTimeline).toHaveBeenCalledTimes(1);
});

it('scopes compressed exercise to the member and rejects future dates', async () => {
  const readExerciseTimeline = vi.fn(async () => ({ archive: [], recent: [] }));
  const app = express();
  app.use('/api/v1/health', createHealthRouter({
    healthOperations: { defaultUsername: () => 'member', currentDate: () => '2026-12-26', readExerciseTimeline },
  }));
  const url = '/api/v1/health/workouts?view=timeline';
  await request(app).get(url).expect(200);
  expect(readExerciseTimeline).toHaveBeenCalledWith('member', '2026-12-26', undefined);
  await request(app).get(url + '&metric=unknown').expect(400);
  await request(app).get(url + '&through=2026-12-27').expect(400);
  expect(readExerciseTimeline).toHaveBeenCalledTimes(1);
});
