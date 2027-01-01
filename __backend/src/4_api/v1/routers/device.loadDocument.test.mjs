import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createDeviceRouter } from './device.mjs';

function appWith(result = { ok: true }) {
  const dispatchService = {
    configured: () => true, logLoadStart: vi.fn(), checkInput: () => ({ ok: true }), load: vi.fn().mockResolvedValue(result),
  };
  const app = express();
  app.use(express.json());
  app.use('/api/v1/device', createDeviceRouter({ dispatchService }));
  return { app, dispatchService };
}
const load = (app, query) => request(app).get('/api/v1/device/tv/load?' + query);

describe('GET /api/v1/device/:id/load: a document opened at a place', () => {
  it('passes the page and the range, as numbers, with the display', async () => {
    const { app, dispatchService } = appWith();
    const response = await load(app, 'display=komga:b&page=125&range=125-128');
    expect(response.status).toBe(200);
    expect(dispatchService.load).toHaveBeenCalledWith('tv', { display: 'komga:b', page: 125, range: [125, 128] }, { sendKind: 'home-automation' });
  });

  it('takes a page alone and a range alone', async () => {
    const { app, dispatchService } = appWith();
    await load(app, 'display=komga:b&page=7');
    await load(app, 'display=komga:b&range=7-7');
    expect(dispatchService.load.mock.calls.map(([, query]) => query)).toEqual([
      { display: 'komga:b', page: 7 }, { display: 'komga:b', range: [7, 7] },
    ]);
  });

  it.each([
    ['page=abc', /page/], ['page=0', /page/], ['page=-3', /page/], ['page=1.5', /page/], ['page=', /page/], ['page=3&page=4', /page/],
    ['page=12abc', /page/], ['range=9-3', /range/], ['range=5', /range/], ['range=a-b', /range/], ['range=1-2-3', /range/],
    ['range=0-4', /range/], ['range=', /range/], ['range=125,128', /range/],
  ])('refuses %s with a 400 and loads nothing', async (place, words) => {
    const { app, dispatchService } = appWith();
    const response = await load(app, 'display=komga:b&' + place);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(response.body.error).toMatch(words);
    expect(dispatchService.load).not.toHaveBeenCalled();
  });

  it('refuses a page or a range with nothing to display', async () => {
    const { app, dispatchService } = appWith();
    for (const query of ['play=plex:1&page=3', 'range=3-4']) {
      const response = await load(app, query);
      expect(response.status).toBe(400);
      expect(response.body.error).toMatch(/display/);
    }
    expect(dispatchService.load).not.toHaveBeenCalled();
  });

  it('leaves a display with no place as it was', async () => {
    const { app, dispatchService } = appWith();
    await load(app, 'display=art:quiet&stay=under');
    expect(dispatchService.load).toHaveBeenCalledWith('tv', { display: 'art:quiet', stay: 'under' }, { sendKind: 'home-automation' });
  });

  it('answers 422 UNSUPPORTED when the screen does not show documents', async () => {
    const { app } = appWith({ ok: false, failedStep: 'load', code: 'UNSUPPORTED', error: 'This device does not show documents' });
    const response = await load(app, 'display=komga:b&page=125');
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ ok: false, code: 'UNSUPPORTED', failedStep: 'load', error: 'This device does not show documents' });
  });
});
