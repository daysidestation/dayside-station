import { expect, it } from 'vitest';
import { endpoints, httpRequest } from './endpoints.js';

const row = (id, operation, channel = 'http', area = 'station') => ({ id, operation, channel, area });

it.each([
  ['GET /api/v1', '/'], ['GET /api/v1/', '/'], ['HEAD /api/v1/station/:id', '/station/:id'],
  ['POST /api/v10/other', '/api/v10/other'], ['GET /api/v1beta', '/api/v1beta'],
  ['PATCH /custom/api/v1/file', '/custom/api/v1/file'], ['OPTIONS /', '/'],
])('shortens only the default base of %s for display', (operation, path) => {
  const [method, address] = operation.split(' ');
  expect(httpRequest(row('x', operation))).toEqual({ method, path, address });
});

it('keeps addresses exact, keeps each declaration and orders the methods within one service', () => {
  const rows = [
    row('set', 'POST /api/v1/name'), row('get2', 'GET /api/v1/name'), row('head', 'HEAD /api/v1/name'),
    row('different', 'GET /api/v1/name', 'http', 'elsewhere'), row('other', 'GET /name'),
    row('get1', 'GET /api/v1/name'), row('one', 'GET /api/v1/name/:id'),
    row('slash', 'GET /api/v1/name/'), row('next', 'GET /api/v10/name'),
  ].map(Object.freeze);
  const groups = endpoints(Object.freeze(rows));
  expect(groups.map(group => group.map(item => item.id))).toEqual([
    ['get1', 'get2', 'head', 'set'], ['different'], ['other'], ['one'], ['slash'], ['next'],
  ]);
  expect(groups.flat()).toHaveLength(rows.length);
  expect(rows[0].id).toBe('set');
});

it('leaves browser paths, commands, jobs, events and unrecognised strings alone', () => {
  const rows = [row('a', '/api/v1/thing', 'spa'), row('b', 'GET /api/v1/thing', 'cli'), row('c', 'night:job', 'job'),
    row('d', 'GET /api/v1/thing', 'ws'), row('e', 'unknown'), row('f', 'unknown')];
  expect(rows.map(httpRequest)).toEqual(rows.map(() => null));
  expect(endpoints(rows)).toEqual(rows.map(item => [item]));
});
