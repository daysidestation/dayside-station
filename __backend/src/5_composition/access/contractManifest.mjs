import Ajv from 'ajv';
import schema from './apiContract.schema.json' with { type: 'json' };

const validate = new Ajv({ allErrors: true, strict: false, ownProperties: true }).compile(schema);
const errors = () => validate.errors.map(error => error.instancePath + ' ' + error.message);

// Both forms are checked against the same manifest schema. The group is a
// static method-by-path matrix; expansion never consults runtime inventory.
export function expandContractManifest(manifest) {
  if (!validate(manifest)) return { errors: errors() };
  const { operationGroups = [], ...declaration } = manifest;
  declaration.operations = [...declaration.operations, ...operationGroups.flatMap(({ defaults, methods, paths }) =>
    methods.flatMap(method => paths.map(({ path, id }) => ({
      ...structuredClone(defaults), operation: method + ' ' + path, operationId: id + '.' + method.toLowerCase(),
    }))))];
  if (!validate(declaration)) return { errors: errors() };
  return { declaration, errors: [] };
}
