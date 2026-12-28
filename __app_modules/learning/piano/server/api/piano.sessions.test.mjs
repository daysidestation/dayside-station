// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createPianoRouter } from './piano.mjs';
import { PianoSessions } from '../application/PianoSessions.mjs';

const id = '11111111-2222-4333-8444-555555555555';
const body = { started: '2026-05-04T10:00:00.000Z', lastPlayed: '2026-05-04T10:12:30.000Z', notes: 900, instrument: 'Digital Keyboard' };
const silent = { info() {}, warn() {}, error() {}, debug() {} };

function app(user, pianoSessions) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { if (user) req.user = { sub: user }; next(); });
  a.use('/piano', createPianoRouter({ pianoContainer: { studioDatastore: {} }, idFactory: () => 'x', producerRecords: {}, pianoSessions, logger: silent }));
  return request(a);
}
function sessions() {
  const kept = new Map();
  return new PianoSessions({ store: { find: key => kept.get(key) ?? null, save: session => kept.set(session.id, session) }, clock: () => Date.parse('2026-06-01') });
}

describe('piano sessions', () => {
  it('ignores a player named by the sender, and marks only the caller', async () => {
    const service = sessions();
    const kept = await app('player', service).put(`/piano/sessions/${id}`).send({ ...body, player: 'other' });
    expect([kept.status, kept.body]).toEqual([200, { sitting: { id, ...body, player: null } }]);
    const mine = await app('player', service).put(`/piano/sessions/${id}/player`).send({ mine: true, player: 'other' });
    expect(mine.body.sitting.player).toBe('player');
    expect((await app('other', service).put(`/piano/sessions/${id}/player`).send({ mine: true })).status).toBe(409);
    expect((await app(null, service).put(`/piano/sessions/${id}/player`).send({ mine: true })).status).toBe(403);
  });

  it('says what is wrong, and that it is not set up', async () => {
    expect((await app('player', sessions()).put(`/piano/sessions/${id}`).send({})).status).toBe(400);
    expect((await app('player', sessions()).put(`/piano/sessions/${id}/player`).send({ mine: true })).status).toBe(404);
    expect((await app('player', null).put(`/piano/sessions/${id}`).send(body)).status).toBe(503);
  });
});
