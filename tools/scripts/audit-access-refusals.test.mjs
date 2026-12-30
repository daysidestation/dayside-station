// @vitest-environment node
import { expect, it } from 'vitest';
import { compare, refusalsIn, watched } from './audit-access-refusals.mjs';

it('finds every way a route turns a caller away', () => {
  for (const line of ['res.sendStatus(403)', 'res.status(401).json({})', 'return res.sendStatus(nobody ? 401 : 403)', 'if (!x) deny(401);',
    "Object.assign(new Error('no'), { status: 403 })", "throw new AuthorizationError('no')"]) expect(refusalsIn(line), line).toBe(1);
  for (const line of ['res.sendStatus(404)', 'if (error.status === 403) retry()', '[401, 403].includes(status)']) expect(refusalsIn(line), line).toBe(0);
});

it('watches the routes and leaves the access layer alone', () => {
  expect(watched('__app_modules/money/economy/server/api/economy.mjs')).toBe(true);
  expect(watched('__backend/src/4_api/v1/routers/device.mjs')).toBe(true);
  for (const file of ['__backend/src/5_composition/access/pairAhead.mjs', '__backend/src/4_api/middleware/outsideDoor.mjs',
    '__capabilities/iam/server/api/accessMode.mjs', '__app_modules/money/economy/server/api/economy.test.mjs', 'tools/cli/x.mjs']) expect(watched(file), file).toBe(false);
});

it('reports a new refusal, and a list that is longer than the tree', () => {
  expect(compare({ a: 1 }, { a: 1 })).toEqual([]);
  expect(compare({ a: 1 }, { a: 2, b: 1 })).toEqual(['a: 1 new refusal (1 listed, 2 found)', 'b: 1 new refusal (0 listed, 1 found)']);
  expect(compare({ a: 2 }, { a: 1 })).toEqual(['a: 1 fewer than listed. Run with --write.']);
});
