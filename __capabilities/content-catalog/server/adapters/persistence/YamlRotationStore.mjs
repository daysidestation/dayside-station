import { buildContainedPath, loadYamlSafe } from '#system/utils/FileIO.mjs';

export class YamlRotationStore {
  constructor({ rootDir, logger } = {}) { this.rootDir = rootDir; this.logger = logger; }
  read(program) {
    if (!this.rootDir || typeof program !== 'string' || !/^[a-z0-9-]+$/.test(program)) return null;
    const file = buildContainedPath(this.rootDir, program);
    const data = file && loadYamlSafe(file);
    if (!data || !Array.isArray(data.groups)) return null;
    return data;
  }
}
