import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { expect, it } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { createDisabledSupervisionRouter } from './server/api/supervision.mjs';

const path = '/api/v1/supervision/bootstrap';

it('tells anyone whether supervision is on, so a signed-out browser can reach the sign-in page', async () => {
  const { as, valid, compiled } = await routerFixture({ owner: '__app_modules/household/supervision', count: 2, owned: () => true,
    mount: app => app.use('/api/v1/supervision', createDisabledSupervisionRouter()) });
  for (const caller of [null, 'member']) {
    expect(valid('get', path, observeOutcome('supervision.bootstrap.get', 'public', await as(caller).get(path).expect(200)))).toEqual({ enabled: false });
    await as(caller).head(path).expect(200);
  }
  // A configured workflow answers the same route with the screen's own details.
  const { schema } = compiled.openApi.paths[path].get.responses[200].content['application/json'];
  expect(validateApiPayload(schema, { enabled: true, deviceId: 'den-tv' }, compiled.openApi)).toEqual([]);
});
