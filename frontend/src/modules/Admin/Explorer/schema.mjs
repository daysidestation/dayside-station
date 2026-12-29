import Ajv2020 from 'ajv/dist/2020.js';

export function resolveReference(document, value) {
  const seen = new Set();
  while (value?.$ref) {
    if (!value.$ref.startsWith('#/') || seen.has(value.$ref)) return null;
    seen.add(value.$ref);
    value = value.$ref.slice(2).split('/').reduce((node, part) => {
      const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
      return Object.hasOwn(node ?? {}, key) ? node[key] : undefined;
    }, document);
  }
  return value;
}

export function schemaValidator(document) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false, ownProperties: true });
  const validators = new Map();
  return (schema, value, label) => {
    if (schema === undefined) return null;
    try {
      if (!validators.has(schema)) {
        validators.set(schema, ajv.compile({ components: document.components, allOf: [schema] }));
      }
      return validators.get(schema)(value) ? null : `${label} does not match its schema.`;
    } catch {
      return `${label} schema could not be validated.`;
    }
  };
}

export function exampleValue(document, descriptor) {
  const schema = resolveReference(document, descriptor?.schema);
  const named = Object.values(descriptor?.examples ?? {})[0];
  return descriptor?.example ?? resolveReference(document, named)?.value ?? schema?.examples?.[0] ?? schema?.example ?? schema?.default;
}

export function requestExample(document, media, selector) {
  const schema = resolveReference(document, media?.schema);
  const examples = [
    { value: media?.example },
    ...Object.values(media?.examples ?? {}).map(example => resolveReference(document, example)),
    ...(Array.isArray(schema?.examples) ? schema.examples.map(value => ({ value })) : []),
    { value: schema?.example }, { value: schema?.default },
  ].filter(example => example?.value !== undefined);
  if (selector?.in !== 'body') return examples[0] ?? {};
  const { name, value } = selector;
  const records = examples.filter(example => example.value && typeof example.value === 'object' && !Array.isArray(example.value));
  const sample = records.find(example => example.value[name] === value)
    ?? records.find(example => !Object.hasOwn(example.value, name));
  return { value: { ...sample?.value, [name]: value }, summary: sample?.summary };
}

export function responseIssues(document, operation, result, validate) {
  const response = resolveReference(document, operation.responses?.[result.status]
    ?? operation.responses?.[`${Math.floor(result.status / 100)}XX`] ?? operation.responses?.default);
  if (!response) return ['Response status is not declared.'];
  const content = response.content;
  if (!content || !Object.keys(content).length) return [];
  const media = result.headers['content-type']?.split(';')[0].trim().toLowerCase();
  const descriptor = content[media] ?? content[`${media?.split('/')[0]}/*`] ?? content['*/*'];
  if (!media || !descriptor) return ['Response media type is not declared.'];
  return [validate(descriptor.schema, result.body, 'Response body')].filter(Boolean);
}
