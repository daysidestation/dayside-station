import { InfrastructureError } from '#system/utils/errors/index.mjs';

// YAML exceptions include an excerpt of the original record. Neither the
// exception nor its cause should reach a route or structured diagnostic.
export function readSchoolRecord(label, read) {
  try {
    return read();
  } catch (error) {
    const code = error?.name === 'YAMLException' ? 'YAML_MALFORMED' : error?.code ?? 'YAML_READ_FAILED';
    throw new InfrastructureError(`Cannot read ${label}. Check access or restore a verified copy.`, { code });
  }
}
