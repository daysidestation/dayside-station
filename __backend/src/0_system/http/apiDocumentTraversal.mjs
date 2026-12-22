// Walk OpenAPI objects and JSON Schema subschemas, keeping instance data in
// examples, defaults, enums, const, and link expressions opaque.
export function resolveApiReference(ref, document) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  return ref.slice(2).split('/').map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((target, segment) => target && Object.hasOwn(target, segment) ? target[segment] : undefined, document);
}

const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];
const componentKinds = { schemas: 'schema', responses: 'response', parameters: 'parameter', examples: 'example',
  requestBodies: 'requestBody', headers: 'header', securitySchemes: 'securityScheme', links: 'link',
  callbacks: 'callback', pathItems: 'pathItem', mediaTypes: 'mediaType' };
const schemaMaps = ['$defs', 'definitions', 'properties', 'patternProperties', 'dependentSchemas'];
const schemaArrays = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const schemaChildren = ['items', 'contains', 'propertyNames', 'additionalProperties', 'unevaluatedProperties', 'unevaluatedItems', 'not', 'if', 'then', 'else', 'additionalItems', 'contentSchema'];
const locationFor = (location, key) => `${location}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;

export function walkApiDocument(document, { reference = () => {}, schema = () => {}, payload = () => {}, security = () => {} } = {}) {
  const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const entries = value => isObject(value) ? Object.entries(value) : [];
  const map = (value, location, visit, skipExtensions = false) => {
    for (const [name, item] of entries(value)) {
      if (!skipExtensions || !name.startsWith('x-')) visit(item, locationFor(location, name));
    }
  };
  const array = (value, location, visit) => {
    if (Array.isArray(value)) value.forEach((item, index) => visit(item, locationFor(location, index)));
  };
  function schemaReferences(value, location) {
    if (!isObject(value)) return;
    if (Object.hasOwn(value, '$ref')) reference(value.$ref, location);
    for (const name of schemaMaps) map(value[name], locationFor(location, name), schemaReferences);
    for (const name of schemaArrays) array(value[name], locationFor(location, name), schemaReferences);
    for (const name of schemaChildren) schemaReferences(value[name], locationFor(location, name));
  }
  function resolveExample(example) {
    const seen = new Set();
    while (isObject(example) && Object.hasOwn(example, '$ref')) {
      if (seen.has(example.$ref)) return undefined;
      seen.add(example.$ref);
      example = resolveApiReference(example.$ref, document);
    }
    return example;
  }
  function objectExamples(value, location) {
    const dataSchema = value.schema;
    const schemaLocation = locationFor(location, 'schema');
    if (Object.hasOwn(value, 'example') && dataSchema !== undefined) payload(dataSchema, value.example, locationFor(location, 'example'), schemaLocation);
    map(value.examples, locationFor(location, 'examples'), (example, exampleLocation) => {
      visit('example', example, exampleLocation);
      const item = resolveExample(example);
      if (!isObject(item) || dataSchema === undefined) return;
      for (const key of ['value', 'dataValue']) {
        if (Object.hasOwn(item, key)) payload(dataSchema, item[key], locationFor(exampleLocation, key), schemaLocation);
      }
    });
  }
  function visit(kind, value, location) {
    if (kind === 'schema') {
      schema(value, location);
      schemaReferences(value, location);
      return;
    }
    if (!isObject(value)) return;
    if (Object.hasOwn(value, '$ref')) reference(value.$ref, location);
    const child = (name, childKind) => {
      if (Object.hasOwn(value, name)) visit(childKind, value[name], locationFor(location, name));
    };
    const children = (name, childKind, skipExtensions = false) => map(value[name], locationFor(location, name),
      (item, path) => visit(childKind, item, path), skipExtensions);
    const list = (name, childKind) => array(value[name], locationFor(location, name), (item, path) => visit(childKind, item, path));
    switch (kind) {
      case 'pathItem':
        for (const method of methods) child(method, 'operation');
        children('additionalOperations', 'operation');
        list('parameters', 'parameter');
        break;
      case 'operation':
        if (Array.isArray(value.security)) security(value.security);
        list('parameters', 'parameter');
        child('requestBody', 'requestBody');
        children('responses', 'response', true);
        children('callbacks', 'callback');
        break;
      case 'callback':
        map(value, location, (item, path) => visit('pathItem', item, path), true);
        break;
      case 'response':
        children('headers', 'header');
        children('links', 'link');
        children('content', 'mediaType');
        break;
      case 'requestBody':
        children('content', 'mediaType');
        break;
      case 'parameter':
      case 'header':
        child('schema', 'schema');
        children('content', 'mediaType');
        objectExamples(value, location);
        break;
      case 'mediaType':
        child('schema', 'schema');
        child('itemSchema', 'schema');
        children('encoding', 'encoding');
        list('prefixEncoding', 'encoding');
        child('itemEncoding', 'encoding');
        objectExamples(value, location);
        break;
      case 'encoding':
        children('headers', 'header');
        children('encoding', 'encoding');
        list('prefixEncoding', 'encoding');
        child('itemEncoding', 'encoding');
        break;
    }
  }
  map(document?.paths, '/paths', (value, location) => visit('pathItem', value, location), true);
  map(document?.webhooks, '/webhooks', (value, location) => visit('pathItem', value, location));
  for (const [section, kind] of Object.entries(componentKinds)) {
    map(document?.components?.[section], `/components/${section}`, (value, location) => visit(kind, value, location));
  }
}
