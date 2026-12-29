import { dirname } from 'node:path';
import * as FileIO from '#system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { canonical } from '#system/utils/canonicalJson.mjs';
import { IProgramStore } from '../application/ports/IProgramStore.mjs';
import { checkRevision, validateRecord } from '../domain/Program.mjs';

export class ProgramStore extends IProgramStore {
  constructor({ path, io = FileIO, lock = acquireExclusiveFileLock }) {
    super();
    Object.assign(this, { path, io, lock });
  }

  async list() {
    if (!this.path) throw new InfrastructureError('Library not configured');
    let raw;
    try {
      raw = this.io.readTextFromPath(this.path);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new InfrastructureError('Library unreadable', { cause: error });
    }
    try {
      const programs = JSON.parse(raw);
      programs.forEach(validateRecord);
      if (new Set(programs.map(row => row.id)).size !== programs.length) throw new Error('Duplicate program');
      return programs;
    } catch (error) {
      throw new InfrastructureError('Library corrupted', { cause: error });
    }
  }

  async read({ id }) {
    return (await this.list()).find(row => row.id === id) ?? null;
  }

  async save(program, expectedRevision) {
    let held;
    try {
      this.io.ensureDir(dirname(this.path));
      held = await this.lock(this.path + '.lock');
      const programs = await this.list();
      const index = programs.findIndex(row => row.id === program.id);
      const prior = programs[index];
      checkRevision(prior, expectedRevision);
      validateRecord(program);
      const previous = prior?.versions ?? [];
      if (program.revision !== expectedRevision + 1 || program.versions.length > previous.length + 1
          || canonical(program.versions.slice(0, previous.length)) !== canonical(previous)) {
        throw new Error('Invalid program revision');
      }
      programs[index < 0 ? programs.length : index] = program;
      this.io.writeFileAtomic(this.path, JSON.stringify(programs), { preserveMode: true });
    } catch (error) {
      if (error.code === 'stale_revision' || error instanceof InfrastructureError) throw error;
      throw new InfrastructureError('Library write failed', { cause: error });
    } finally {
      await held?.release();
    }
  }
}
