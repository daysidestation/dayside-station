import Ajv from 'ajv';
import schema from './apiContract.schema.json' with { type: 'json' };

// Required for new variants by the documentation debt check. Installed and
// historical manifests can omit a decision, but supplied values must validate.
export const documentationDecisions = Object.freeze(['publication', 'stability', 'sandbox', 'documentation']);

const validate = new Ajv({ allErrors: true, strict: false, ownProperties: true }).compile(schema);
// A permission's position in the file says little, so its errors also carry its ID.
const errors = manifest => validate.errors.map(({ instancePath, message }) => {
  const id = manifest?.permissions?.[/^\/permissions\/(\d+)/.exec(instancePath)?.[1]]?.id;
  return instancePath + (typeof id === 'string' ? ` (${id})` : '') + ' ' + message;
});

// Both forms are checked against the same manifest schema. The group is a
// static method-by-path matrix; expansion never consults runtime inventory.
export function expandContractManifest(manifest) {
  if (!validate(manifest)) return { errors: errors(manifest) };
  const { operationGroups = [], ...declaration } = manifest;
  declaration.operations = [...declaration.operations, ...operationGroups.flatMap(({ defaults, methods, paths }) =>
    methods.flatMap(method => paths.map(({ path, id }) => ({
      ...structuredClone(defaults), operation: method + ' ' + path, operationId: id + '.' + method.toLowerCase(),
    }))))];
  if (!validate(declaration)) return { errors: errors(declaration) };
  return { declaration, errors: [] };
}
