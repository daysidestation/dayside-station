import path from 'node:path';
import { loadYaml, loadYamlForUpdate, resolveYamlPath, saveYaml } from '#system/utils/FileIO.mjs';

/** Compatibility persistence boundary for remaining household YAML consumers. */
export class HouseholdYamlDocumentStore {
  constructor({ householdDirectory } = {}) {
    if (!householdDirectory) throw new Error('HouseholdYamlDocumentStore requires householdDirectory');
    this.householdDirectory = householdDirectory;
  }
  load = (relativePath) => loadYaml(path.join(this.householdDirectory, relativePath));
  // A writer needs both verified absence and the actual extension to replace.
  loadForUpdate = (relativePath, valid) => {
    const base = path.join(this.householdDirectory, relativePath);
    const { file, value } = loadYamlForUpdate(base, valid);
    if (file === base + '.yml' && resolveYamlPath(base + '.yaml')) {
      throw new Error('Conflicting household YAML documents');
    }
    return { path: file ? path.relative(this.householdDirectory, file) : relativePath, value };
  };
  save = (relativePath, value) => saveYaml(path.join(this.householdDirectory, relativePath), value);
}
