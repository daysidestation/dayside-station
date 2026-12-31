// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import createCostRouter from './cost.mjs';

function harness(householdId = 'home') {
  const costApiService = Object.fromEntries(
    ['dashboard', 'spendByCategory', 'spendByUser', 'spendByResource', 'entries', 'budgetStatuses']
      .map(name => [name, vi.fn(() => ({ ok: true }))]));
  const app = express();
  app.use((req, res, next) => { req.householdId = householdId; next(); });
  app.use(createCostRouter({ costApiService }));
  return { app, costApiService };
}

const routes = [['/dashboard', 'dashboard'], ['/spend/category', 'spendByCategory'], ['/spend/user', 'spendByUser'],
  ['/spend/resource', 'spendByResource'], ['/entries', 'entries'], ['/budgets', 'budgetStatuses']];

describe('cost queries are scoped to the request household', () => {
  it.each(routes)('%s reads the request household when none is named', async (path, operation) => {
    const { app, costApiService } = harness();
    await request(app).get(path).expect(200);
    expect(costApiService[operation].mock.calls[0][0].household).toBe('home');
  });

  it.each(routes)('%s reads its own household when another is named', async (path, operation) => {
    const { app, costApiService } = harness();
    await request(app).get(`${path}?household=other`).expect(200);
    expect(costApiService[operation].mock.calls[0][0].household).toBe('home');
  });

  it('accepts the request household named explicitly', async () => {
    const { app } = harness();
    await request(app).get('/dashboard?household=home').expect(200);
  });
});
