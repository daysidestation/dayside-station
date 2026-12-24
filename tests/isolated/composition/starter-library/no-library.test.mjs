import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { installedStarterLibraryRouter } from '#composition/starterLibrary.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

it('a station without a library answers that nothing is installed, and still has no items or files', async () => {
  const app = express().use('/api/v1', createApiRouter({ safeConfig: {}, routers: { starterLibrary: installedStarterLibraryRouter(null) }, logger }));
  const list = await request(app).get('/api/v1/starter-library/items?kind=score');
  expect([list.status, list.body]).toEqual([200, { items: [] }]);
  expect((await request(app).get('/api/v1/starter-library/items/starter:any')).status).toBe(404);
  expect((await request(app).get('/api/v1/starter-library/assets/any')).status).toBe(404);
});

it('a station with a library keeps its own router', () => {
  const starterLibraryRouter = express.Router();
  expect(installedStarterLibraryRouter({ starterLibraryRouter })).toBe(starterLibraryRouter);
});
