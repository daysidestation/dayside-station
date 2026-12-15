import { Launch } from '../../../domain/launch/Launch.mjs';
import { ScopeLanes } from './ScopeLanes.mjs';

/**
 * ILaunchRepository in memory: for tests, and the default of the old-name
 * ParticipantLaunchService (kept one phase). The installed server uses RuntimeLaunchRepository.
 */
export class MemoryLaunchRepository {
  #records = new Map();
  #lanes = new ScopeLanes();

  withScope(scopeKey, fn) { return this.#lanes.run(scopeKey, fn); }
  async all() { return [...this.#records.values()].map((record) => Launch.fromRecord(record)); }
  async inScope(scopeKey) { return (await this.all()).filter((l) => l.scopeKey === scopeKey).sort((a, b) => a.attempt - b.attempt); }
  async withResumeKey(resumeKey) { return (await this.all()).filter((l) => l.resumeKey === resumeKey); }
  async withOccurrence(occurrenceKey) { return (await this.all()).filter((l) => l.occurrenceKey === occurrenceKey); }
  async get(launchId) { const record = this.#records.get(launchId); return record ? Launch.fromRecord(record) : null; }
  async save(launch) { this.#records.set(launch.id, launch.toRecord()); }
  async remove(launchId) { return this.#records.delete(launchId); }
}
