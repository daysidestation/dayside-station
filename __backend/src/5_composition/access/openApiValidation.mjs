import Ajv2020 from 'ajv/dist/2020.js';
import { resolveApiReference, walkApiDocument } from '#system/http/apiDocumentTraversal.mjs';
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

function withPayloadValidator(schema, document, check) {
  // JSON pointers in Schema Objects are relative to the OpenAPI document.
  const root = { ...document, allOf: [schema] };
  try {
    return check(ajv.compile(root));
  } catch (error) {
    return [error.message];
  } finally {
    ajv.removeSchema(root);
  }
}

export function validateApiPayload(schema, payload, document) {
  return withPayloadValidator(schema, document, validate => validate(payload) ? [] : details(validate.errors));
}

export function validateApiDocument(document) {
  const issues = [];
  if (!validateDocument(document)) issues.push({ code: 'invalid-openapi', detail: details(validateDocument.errors) });
  walkApiDocument(document, {
    reference(ref, location) {
      const target = resolveApiReference(ref, document);
      if (target === null || (typeof target !== 'object' && typeof target !== 'boolean')) {
        issues.push({ code: 'invalid-reference', detail: ref, location });
      }
    },
    schema(value, location) {
      const errors = withPayloadValidator(value, document, () => []);
      if (errors.length) issues.push({ code: 'invalid-payload-schema', location, detail: errors });
    },
    payload(schema, value, location) {
      const errors = validateApiPayload(schema, value, document);
      if (errors.length) issues.push({ code: 'invalid-example', location, detail: errors });
    },
  });
  return issues;
}
