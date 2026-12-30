// @vitest-environment node
import { expect, it } from 'vitest';
import { compare, refusalsIn, watched } from './audit-access-refusals.mjs';

it('finds every way a route turns a caller away', () => {
  for (const line of ['res.sendStatus(403)', 'res.status(401).json({})', 'return res.sendStatus(nobody ? 401 : 403)', 'if (!x) deny(401);',
    "Object.assign(new Error('no'), { status: 403 })", "throw new AuthorizationError('no')"]) expect(refusalsIn(line), line).toHaveLength(1);
  for (const line of ['res.sendStatus(404)', 'if (error.status === 403) retry()', '[401, 403].includes(status)']) expect(refusalsIn(line), line).toEqual([]);
});

it('finds a refusal behind a helper, in a table and by its code', () => {
  for (const line of ["return refusal(403, 'forbidden');", 'return { status: assumed ? 403 : 409 };', 'const STATUS = { denied: 403, missing: 404 };',
    "throw httpError('authorization_denied', 'no');", 'if (status === 403) return refusal(403);']) expect(refusalsIn(line), line).toHaveLength(1);
  // A path with a star opens no comment.
  expect(refusalsIn("router.get('/files/*', deny);\nres.sendStatus(403);\n/** done */")).toEqual(['res.sendStatus(403);']);
  for (const line of ['// a 403 is final', '/* 401 */', "if (error.code === 'authorization_denied') hide();"]) expect(refusalsIn(line), line).toEqual([]);
});

it('watches the routes and leaves the access layer alone', () => {
  expect(watched('__app_modules/money/economy/server/api/economy.mjs')).toBe(true);
  expect(watched('__backend/src/4_api/v1/routers/device.mjs')).toBe(true);
  for (const file of ['__backend/src/5_composition/access/pairAhead.mjs', '__backend/src/4_api/middleware/outsideDoor.mjs',
    '__capabilities/iam/server/api/accessMode.mjs', '__app_modules/money/economy/server/api/economy.test.mjs', 'tools/cli/x.mjs']) expect(watched(file), file).toBe(false);
});

it('reports a new refusal, a swapped one and a listed one that is gone', () => {
  expect(compare({ a: ['x'] }, { a: ['x'] })).toEqual([]);
  expect(compare({ a: ['x'] }, { a: ['x', 'x'], b: ['y'] })).toEqual(['a: new: x', 'b: new: y']);
  expect(compare({ a: ['x'] }, { a: ['y'] })).toEqual(['a: new: y', 'a: gone: x']);
  expect(compare({ a: ['x'] }, {})).toEqual(['a: gone: x']);
});
