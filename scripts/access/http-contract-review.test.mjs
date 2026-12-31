import { expect, it } from 'vitest';
import { auditFlags, reviewHttp } from './http-contract-review.mjs';

function fixture() {
  const entry = { operationId: 'sample.read', description: 'Read one record.', security: [{ session: [] }],
    responses: { 200: { description: 'Record', content: { 'application/json': { schema: { type: 'object' }, example: {} } } },
      403: { $ref: '#/components/responses/Forbidden' } },
    'x-dayside-iam': { variants: { '': { action: 'sample.read', effects: ['read'], access: 'protected' } } } };
  const document = { openapi: '3.2.0', info: { title: 'Sample', version: '1' }, paths: { '/sample': { get: entry } },
    components: { securitySchemes: { session: { type: 'http', scheme: 'bearer' } },
      responses: { Forbidden: { description: 'Access refused', content: { 'text/plain': { schema: { type: 'string' }, example: 'Forbidden' } } } } } };
  const flags = auditFlags([{ owner: 'sample', permissions: [{ id: 'sample.read', effects: ['read'] }],
    operations: [{ channel: 'http', operationId: entry.operationId, operation: 'GET /sample', variant: '',
      registeredDispatch: { owner: 'proxy' }, access: 'protected', action: 'sample.read',
      http: { security: entry.security, responses: { 200: entry.responses[200] } } }] }]);
  return { document, entry, flags };
}

it('resolves shared refusals and records the actual response to missing proof', () => {
  const { document, flags } = fixture();
  const result = reviewHttp(document, flags);
  expect(result.issues).toEqual([]);
  expect(result.rows[0]).toMatchObject({ flags: ['description', '401', '403'],
    dispositions: { 401: { status: 403 }, 403: { status: 403 } },
    responses: { 403: { content: [{ type: 'text/plain', examples: 1 }] } } });
});

it('keeps an unsupported 401, missing example and changed effects open', () => {
  const { document, flags, entry } = fixture();
  entry.responses[401] = entry.responses[403];
  entry['x-dayside-iam'].variants[''].effects = ['execute'];
  delete entry.responses[200].content['application/json'].example;
  expect(reviewHttp(document, flags).issues.map(i => i.code)).toEqual(['effects', 'response-example-200', 'unexpected-401']);
});

it('does not use a generic denial to excuse missing authentication documentation', () => {
  const { document, flags } = fixture();
  flags[0].registeredDispatch.owner = 'school';
  expect(reviewHttp(document, flags).issues).toContainEqual({ id: 'sample.read', code: 'unexplained-401' });
});

it('allows a correction for exactly the differences it names', () => {
  const root = codes => {
    const { document, entry, flags } = fixture();
    entry.operationId = flags[0].operationId = 'proxy.plex-live.base.get';
    entry.responses = { ...codes, 403: entry.responses[403] };
    const json = { 'application/json': { schema: { type: 'object' }, example: {} } };
    flags[0].http.responses = { 200: { description: 'Record', content: json }, 206: { description: 'Part', content: json }, default: { description: 'Other', content: json } };
    return reviewHttp(document, flags);
  };
  const missing = { 404: { description: 'Nothing here', content: { 'application/json': { schema: { type: 'object' }, example: {} } } } };
  const right = root(missing);
  expect(right.issues).toEqual([]);
  expect(right.rows[0].correction.reason).toContain('404');
  const more = root({ ...missing, 200: missing[404] });
  expect(more.issues.map(i => i.code)).toContain('unmatched-correction');
  expect(more.complete).toBe(false);
});
