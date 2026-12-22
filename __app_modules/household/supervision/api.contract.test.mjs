import { expect, it } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { createDisabledSupervisionRouter } from './server/api/supervision.mjs';

const path = '/api/v1/supervision/bootstrap';

it('says whether supervision is on only to a caller holding the household grant', async () => {
  const { as, grant, valid, state, compiled } = await routerFixture({ owner: '__app_modules/household/supervision', count: 2, owned: () => true,
    mount: app => app.use('/api/v1/supervision', createDisabledSupervisionRouter()) });
  for (const method of ['get', 'head']) {
    await as(null)[method](path).expect(401);
    await as('member')[method](path).expect(403);
  }
  expect((await as('member').get(path).expect(403)).body.enabled).toBeUndefined();
  grant('supervision.read');
  await as('other').get(path).expect(403);
  expect(valid('get', path, await as('member').get(path).expect(200))).toEqual({ enabled: false });
  await as('member').head(path).expect(200);
  // A configured workflow answers the same route with the screen's own details.
  const { schema } = compiled.openApi.paths[path].get.responses[200].content['application/json'];
  expect(validateApiPayload(schema, { enabled: true, deviceId: 'den-tv' }, compiled.openApi)).toEqual([]);
  state.current = false;
  await as('member').get(path).expect(403);
  await as('member').head(path).expect(403);
});
