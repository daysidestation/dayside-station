// Films one simulated take through a station's own routes. The clock is the
// test's: fake `Date` first, so a ride of minutes takes seconds.
import express from 'express';
import request from 'supertest';
import { vi } from 'vitest';
import { createRecordingStation } from '../../../__app_modules/wellness/recording/server/composition-station.mjs';

/** Below the display's four-second heartbeat, and often enough to fill every five-second reading. */
const STEP_MS = 3_000;
export const forward = ms => vi.setSystemTime(Date.now() + ms);

/** One running station with a signed-in administrator. */
export async function filmingStation({ studio, cleanups, logger, ...options }) {
  const station = createRecordingStation({
    config: studio.config, householdId: 'home', checkAuthority: async () => ({ allowed: true }), logger, ...options,
  });
  cleanups.push(station.close);
  await station.start();
  const app = express().use(express.json())
    .use((req, _res, next) => { req.user = { sub: 'olive', sid: 'session' }; req.householdId = 'home'; next(); })
    .use(station.operatorRouter);
  const send = async (route, body, status = 200) => (await request(app).post(route).send(body).expect(status)).body;
  const origin = `http://127.0.0.1:${studio.config.displayPort}`;
  const show = (method, body) => request(origin).post('/display/' + method).set('Origin', origin).send(body);
  const look = route => request(app).get(route).expect(200);
  return { station, send, show, look };
}

/** Reserves, acquires, shows and starts a take. */
export async function startTake({ studio, send, show }, takeId = 'take-1') {
  const { generation } = studio.ref;
  const ref = { generation, takeId };
  const { confirmation } = await send('/presentation', { ...ref, programId: 'bike-ride' });
  const { id: grantId } = await send('/takes', { ...studio.selection(confirmation.reportDigest), takeId }, 201);
  await send('/acquire', ref);
  const { displayToken } = await send('/display/bind', { ...ref, screenId: 'studio-screen', controllerId: 'controller-1' });
  const { body: { sessionToken } } = await show('attach', { token: displayToken }).expect(200);
  await send('/start', ref);
  const read = () => show('read', { sessionToken, ...ref });
  return {
    ref, grantId, read,
    detach: () => show('detach', { sessionToken, ...ref }).expect(200),
    /** Rides for `seconds`: `heartRate(second)` and `cadence(second)` give the readings, each different from the one before. */
    async ride(seconds, { heartRate, cadence = second => 80 + second % 2 }) {
      const began = Date.now();
      // A receiver reports a sensor once its count moves, so the first frame only sets the count.
      studio.feed({ bpm: heartRate(0), rpm: cadence(0) });
      for (let second = 0; second < seconds; second += STEP_MS / 1000) {
        const reading = { bpm: heartRate(second), rpm: cadence(second) };
        studio.feed(reading);
        let fedAt = performance.now();
        await vi.waitFor(async () => {
          const { body } = await read().expect(200);
          if (body.metrics.bpm === reading.bpm && body.metrics.rpm === reading.rpm) return;
          // A real sensor says it again all the time, so one lost frame on a busy machine does not end the ride.
          if (performance.now() - fedAt > 250) { studio.feed(reading); fedAt = performance.now(); }
          throw new Error('Reading not shown yet');
        }, { interval: 5, timeout: 10_000 });
        if (second % 60 === 0) await send('/renew', ref);
        forward(Math.min(STEP_MS, began + seconds * 1000 - Date.now()));
      }
      await read().expect(200);
    },
    end: () => send('/end', { ...ref, grantId, reason: 'operator-ended' }),
    handback: () => send('/handback', { generation, grantId, receivers: ['receiver-1'], operatorConfirmed: true }),
  };
}
