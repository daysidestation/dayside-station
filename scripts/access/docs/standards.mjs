import SwaggerParser from '@apidevtools/swagger-parser';
import { Parser } from '@asyncapi/parser';

// Run at the release boundary. Validators may mutate documents, and no
// published schema depends on an external file or network resource.
export async function validateStandards({ openapi, asyncapi }) {
  if (!/^3\.1\.\d+$/.test(openapi?.openapi)) throw new Error('Expected OpenAPI 3.1');
  if (!/^3\.0\.\d+$/.test(asyncapi?.asyncapi)) throw new Error('Expected AsyncAPI 3.0');
  // The 3.1 meta-schema accepts an empty Responses Object. A published
  // operation must describe at least one actual response.
  for (const path of Object.values(openapi.paths ?? {})) {
    for (const op of Object.values(path)) {
      if (op?.responses && !Object.keys(op.responses).length) throw new Error('Empty OpenAPI responses');
    }
  }
  try {
    await SwaggerParser.validate(structuredClone(openapi), { resolve: { external: false } });
  } catch (error) {
    throw new Error('Invalid OpenAPI: ' + error.message, { cause: error });
  }
  const source = JSON.stringify(asyncapi, (key, value) => {
    if (key === '$ref' && !String(value).startsWith('#/')) throw new Error('External AsyncAPI reference');
    return value;
  });
  const { document, diagnostics } = await new Parser().parse(source);
  const errors = diagnostics.filter(item => item.severity === 0);
  if (!document || errors.length) throw new Error('Invalid AsyncAPI: ' + errors.map(item => item.message).join(', '));
}
