import { expect, it } from 'vitest';
import { createFleetRouter } from './fleet.mjs';

it('prevents caching a private detail response', async () => {
  const router = createFleetRouter({ deviceRegistry: { detail: async () => ({ info: [] }) } });
  const headers = {};
  await new Promise((resolve, reject) => router({ url: '/server', method: 'GET', query: {} }, {
    set: (name, value) => { headers[name] = value; },
    json: resolve,
  }, reject));
  expect(headers['Cache-Control']).toContain('no-store');
});

it('gives the checks after a deploy and their pictures to an operator only', async () => {
  const screenChecks = () => ({ results: () => [{ build: 'a1' }], picture: (_id, _build, page) => (page === 'home' ? Buffer.from([0xff, 0xd8]) : null) });
  const ask = (url, operator) => new Promise((resolve, reject) => {
    const answer = { code: 200, set() {}, status(code) { answer.code = code; return answer; }, type(type) { answer.as = type; return answer; },
      json: body => resolve({ code: answer.code, body }), send: body => resolve({ code: answer.code, as: answer.as, body }) };
    createFleetRouter({ deviceRegistry: {}, hardwareChecks: {}, screenChecks, operatorOf: async () => operator })({ url, method: 'GET', query: {} }, answer, reject);
  });
  expect((await ask('/screen/screen-checks', null)).code).toBe(401);
  expect((await ask('/screen/screen-checks/a1/home', null)).code).toBe(401);
  expect((await ask('/screen/screen-checks', 'key')).body.runs).toEqual([{ build: 'a1' }]);
  expect(await ask('/screen/screen-checks/a1/home', 'key')).toMatchObject({ code: 200, as: 'image/jpeg' });
  expect((await ask('/screen/screen-checks/a1/other', 'key')).code).toBe(404);
});
