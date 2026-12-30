import Ajv2020 from 'ajv/dist/2020.js';
import { resolveApiReference, walkApiDocument } from '#system/http/apiDocumentTraversal.mjs';
import openApiSchema from './openapi-3.2-schema-2025-09-17.json' with { type: 'json' };

// The dated OpenAPI Initiative schema is vendored so checks never depend on
// retrieving a remote schema. OpenAPI 3.2's Schema Objects use JSON Schema 2020-12.
const createAjv = () => new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
// Ajv resolves the document's nested dynamic anchor as the root schema.
// This published schema has exactly one dynamic anchor. Resolve its static
// target explicitly, preserving the document schema's intended semantics.
const documentSchema = JSON.parse(JSON.stringify(openApiSchema).replaceAll('"$dynamicRef":"#meta"', '"$ref":"#/$defs/schema"'));
const validateDocument = createAjv().compile(documentSchema);
const details = errors => (errors ?? []).map(error => `${error.instancePath} ${error.message}`);

function validatePayload(validate, payload) {
  if (validate.$async) throw new Error('async schema in sync schema');
  return validate(payload) ? [] : details(validate.errors);
}

function attachedSchemaLocation(schema, node, location = '') {
  if (node === schema) return location;
  for (const [key, child] of Object.entries(node ?? {})) {
    if (!child || typeof child !== 'object') continue;
    const childLocation = location + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
    const found = attachedSchemaLocation(schema, child, childLocation);
    if (found !== undefined) return found;
  }
}

export function validateApiPayload(schema, payload, document) {
  try {
    // Resolve object schemas already in the document by identity. Compiling a
    // second copy would register their IDs and anchors twice.
    if (schema && typeof schema === 'object') {
      const location = attachedSchemaLocation(schema, document);
      if (location !== undefined) {
        return documentPayloadValidators(document)(schema, location, validate => validatePayload(validate, payload));
      }
    }
    // Detached schemas and boolean schemas can use the document-root wrapper.
    return validatePayload(createAjv().compile({ ...document, allOf: [schema] }), payload);
  } catch (error) {
    return [error.message];
  }
}

function documentPayloadValidators(document) {
  const ajv = createAjv();
  let registrationError;
  try {
    ajv.addSchema(document, '');
  } catch (error) {
    registrationError = error;
  }
  const validators = new Map();
  return (schema, location, check) => {
    try {
      if (registrationError) throw registrationError;
      if (!validators.has(location)) {
        // getSchema compiles a subschema without checking its meta-schema.
        // Retain the allOf wrapper's JSON Schema 2020-12 shape validation.
        ajv.validateSchema({ allOf: [schema] }, true);
        const pointer = '#' + location.split('/').map(encodeURIComponent).join('/');
        const validate = ajv.getSchema(pointer);
        if (!validate) throw new Error(`Cannot resolve payload schema at ${location}`);
        // Contract checks are synchronous, including schemas without examples.
        if (schema?.$async || validate.$async) throw new Error('async schema in sync schema');
        validators.set(location, validate);
      }
      return check(validators.get(location));
    } catch (error) {
      return [error.message];
    }
  };
}

export function validateApiDocument(document) {
  const issues = [];
  if (!validateDocument(document)) issues.push({ code: 'invalid-openapi', detail: details(validateDocument.errors) });
  // HEAD has the same status and header metadata as GET, never a payload.
  for (const [path, item] of Object.entries(document?.paths ?? {})) {
    for (const [code, response] of Object.entries(item?.head?.responses ?? {})) {
      const location = '/paths/' + path.replaceAll('~', '~0').replaceAll('/', '~1') + '/head/responses/' + code;
      const seen = new Set();
      let current = response;
      while (current?.$ref && !seen.has(current.$ref)) {
        seen.add(current.$ref);
        current = resolveApiReference(current.$ref, document);
      }
      if (current?.$ref) issues.push({ code: 'cyclic-head-response', location });
      if (current?.content !== undefined) issues.push({ code: 'head-response-content', location });
    }
  }
  const withPayloadValidator = documentPayloadValidators(document);
  walkApiDocument(document, {
    reference(ref, location) {
      const target = resolveApiReference(ref, document);
      if (target === null || (typeof target !== 'object' && typeof target !== 'boolean')) {
        issues.push({ code: 'invalid-reference', detail: ref, location });
      }
    },
    schema(value, location) {
      const errors = withPayloadValidator(value, location, () => []);
      if (errors.length) issues.push({ code: 'invalid-payload-schema', location, detail: errors });
    },
    payload(schema, value, location, schemaLocation) {
      const errors = withPayloadValidator(schema, schemaLocation, validate => validatePayload(validate, value));
      if (errors.length) issues.push({ code: 'invalid-example', location, detail: errors });
    },
  });
  return issues;
}
