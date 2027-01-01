import path from 'path';
import { saveYaml } from '#system/utils/FileIO.mjs';
import { readProgress, readProgressForMap, updatedProgress } from './skylineProgressRecord.mjs';

// Only this file holds manual unlocks and the rider's chosen controls.
export class YamlSkylineInvadersProgressDatastore {
  constructor({ configService } = {}) {
    if (!configService) throw new Error('YamlSkylineInvadersProgressDatastore requires configService');
    this.configService = configService;
  }
  _file(riderId, householdId) {
    return path.join(this.configService.getHouseholdPath('fitness/skyline-invaders/progress', householdId), riderId);
  }
  async find(riderId, householdId) {
    return readProgress(this._file(riderId, householdId), 'invaders').value ?? null;
  }
  async findForMap(riderId, householdId) {
    return readProgressForMap(this._file(riderId, householdId), 'invaders');
  }
  async save(riderId, progress, householdId) {
    const base = this._file(riderId, householdId);
    const { file, value } = readProgress(base, 'invaders');
    saveYaml(file ?? base, updatedProgress('invaders', value, progress));
  }
}
