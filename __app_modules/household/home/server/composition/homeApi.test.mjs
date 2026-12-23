import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

const files = {};
vi.mock('../../../../../__backend/src/5_composition/runtimePersistence.mjs', () => ({
  dataService: { household: { read: (name) => files[name] ?? null } },
}));
const { createHomeDashboardApiRouter } = await import('./homeApi.mjs');

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const configService = { getDefaultHouseholdId: () => 'default', getHouseholdTimezone: () => 'America/New_York' };
// What an unconfigured household actually hands over: a partial stand-in.
const standIn = { getState: async () => null, isConnected: () => false };
const appWith = (haGateway) => express().use(createHomeDashboardApiRouter({ haGateway, configService, logger }));

describe('home dashboard without Home Assistant', () => {
  it.each([['no gateway', null], ['a stand-in gateway', standIn]])('answers instead of crashing with %s', async (_name, gateway) => {
    const app = appWith(gateway);
    const entities = await request(app).get('/entities');
    expect(entities.status).toBe(200);
    expect(entities.body).toMatchObject({ connected: false, entities: [], rooms: [] });
    for (const path of ['/config', '/state', '/timeline?range=today']) expect((await request(app).get(path)).status).toBe(200);
  });

  it('shows saved readings, in rooms, with nothing to switch and nothing from the future', async () => {
    const at = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
    files['home/saved-readings'] = {
      rooms: [{ id: 'kitchen', name: 'Kitchen' }],
      entities: [{ id: 'light.kitchen', name: 'Kitchen light', room: 'kitchen', history: [[at(-3), 'off'], [at(-1), 'on'], [at(2), 'off']] }],
    };
    const app = appWith(standIn);
    const { body } = await request(app).get('/entities');
    expect(body.rooms).toEqual([{ id: 'kitchen', name: 'Kitchen' }]);
    expect(body.entities[0]).toMatchObject({ id: 'light.kitchen', state: 'on', controllable: false, room: { id: 'kitchen' } });
    const history = await request(app).get('/entities/light.kitchen/history?range=24h');
    expect(history.body.intervals).toHaveLength(1);
    delete files['home/saved-readings'];
  });
});
