import Ajv2020 from 'ajv/dist/2020.js';
import openApiSchema from './openapi-3.2-schema-2025-09-17.json' with { type: 'json' };

// The dated OpenAPI Initiative schema is vendored so checks never depend on
// retrieving a remote schema. OpenAPI 3.2's Schema Objects use JSON Schema 2020-12.
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
// Ajv resolves the document's nested dynamic anchor as the root schema.
// This published schema has exactly one dynamic anchor. Resolve its static
// target explicitly, preserving the document schema's intended semantics.
const documentSchema = JSON.parse(JSON.stringify(openApiSchema).replaceAll('"$dynamicRef":"#meta"', '"$ref":"#/$defs/schema"'));
const validateDocument = ajv.compile(documentSchema);
const details = errors => (errors ?? []).map(error => `${error.instancePath} ${error.message}`);

function resolve(ref, document) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  return ref.slice(2).split('/').map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((target, segment) => target && Object.hasOwn(target, segment) ? target[segment] : undefined, document);
}

export function validateApiPayload(schema, payload, document) {
  const root = { allOf: [schema], components: document.components ?? {} };
  try {
    const validate = ajv.compile(root);
    return validate(payload) ? [] : details(validate.errors);
  } catch (error) {
    return [error.message];
  } finally {
    ajv.removeSchema(root);
  }
}

export function validateApiDocument(document) {
  const issues = [];
  if (!validateDocument(document)) issues.push({ code: 'invalid-openapi', detail: details(validateDocument.errors) });
  function visit(value, location) {
    if (!value || typeof value !== 'object') return;
    if (Object.hasOwn(value, '$ref') && resolve(value.$ref, document) === undefined) {
      issues.push({ code: 'invalid-reference', detail: value.$ref, location });
    }
    if (value.schema !== undefined) {
      if (!ajv.validateSchema(value.schema)) issues.push({ code: 'invalid-payload-schema', location, detail: details(ajv.errors) });
      const examples = [];
      if (Object.hasOwn(value, 'example')) examples.push(['example', value.example]);
      for (const [name, example] of Object.entries(value.examples ?? {})) {
        const item = example?.$ref ? resolve(example.$ref, document) : example;
        if (item && Object.hasOwn(item, 'value')) examples.push([name, item.value]);
        if (item && Object.hasOwn(item, 'dataValue')) examples.push([name, item.dataValue]);
      }
      for (const [name, payload] of examples) {
        const errors = validateApiPayload(value.schema, payload, document);
        if (errors.length) issues.push({ code: 'invalid-example', location: `${location}/${name}`, detail: errors });
      }
    }
    for (const [name, child] of Object.entries(value)) visit(child, `${location}/${name}`);
  }
  visit(document, '');
  return issues;
}
