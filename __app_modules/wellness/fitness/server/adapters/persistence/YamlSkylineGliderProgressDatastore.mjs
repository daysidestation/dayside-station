import path from 'path';
import { saveYaml } from '#system/utils/FileIO.mjs';
import { readProgress, readProgressForMap, updatedProgress } from './skylineProgressRecord.mjs';

// The run log can reconstruct best flights. Only this file holds manual unlocks.
export class YamlSkylineGliderProgressDatastore {
  constructor({ configService } = {}) {
    if (!configService) throw new Error('YamlSkylineGliderProgressDatastore requires configService');
    this.configService = configService;
  }
  _file(riderId, householdId) {
    return path.join(this.configService.getHouseholdPath('fitness/skyline-glider/progress', householdId), riderId);
  }
  async find(riderId, householdId) {
    return readProgress(this._file(riderId, householdId), 'glider').value ?? null;
  }
  async findForMap(riderId, householdId) {
    return readProgressForMap(this._file(riderId, householdId), 'glider');
  }
  async save(riderId, progress, householdId) {
    const base = this._file(riderId, householdId);
    const { file, value } = readProgress(base, 'glider');
    saveYaml(file ?? base, updatedProgress('glider', value, progress));
  }
}
