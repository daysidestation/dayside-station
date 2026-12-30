import Ajv from 'ajv';

const ajv = new Ajv({ allErrors: true, strict: false, coerceTypes: false, logger: false, addUsedSchema: false });

// Compiling takes up to half a second, and Ajv keeps whatever it compiled: each
// schema is compiled once, found again by its text, and the oldest is let go.
const KEEP = 200;
const compiled = new Map();
function compile(schema) {
  const text = JSON.stringify(schema);
  let entry = compiled.get(text);
  if (!entry) {
    const json = structuredClone(schema);
    entry = { json, validate: ajv.compile(json) };
    compiled.set(text, entry);
    if (compiled.size > KEEP) {
      const [oldest, { json: dropped }] = compiled.entries().next().value;
      compiled.delete(oldest);
      ajv.removeSchema(dropped);
    }
  }
  return entry;
}

/** Lossless JSON Schema / Standard Schema bridge. Never weaken tool contracts. */
export function standardSchema(schema = { type: 'object', properties: {} }) {
  const { json, validate } = compile(schema);
  return {
    '~standard': {
      version: 1,
      vendor: 'dayside',
      jsonSchema: { input: () => structuredClone(json), output: () => structuredClone(json) },
      validate(value) {
        if (validate(value)) return { value };
        return { issues: validate.errors.map(error => ({
          message: `${error.instancePath || '/'} ${error.message}`,
        })) };
      },
    },
  };
}

export function assertSchema(value, schema, label = 'value') {
  if (!schema) return value;
  const result = standardSchema(schema)['~standard'].validate(value);
  if (result.issues) {
    const error = new Error(`Invalid ${label}: ${result.issues.map(i => i.message).join('; ')}`);
    error.code = 'AGENT_SCHEMA_INVALID';
    throw error;
  }
  return value;
}
