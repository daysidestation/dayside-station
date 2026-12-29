import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import * as FileIO from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { IRelationshipStore } from '../application/ports/IRelationshipStore.mjs';
import { validRelationships } from '../domain/InstructionScope.mjs';

export class RelationshipStore extends IRelationshipStore {
  constructor({ path, io = FileIO, lock = acquireExclusiveFileLock }) {
    super();
    Object.assign(this, { path, io, lock });
  }

  async compareAndSwap(expected, next, committed, permit) {
    let held;
    try {
      held = await this.lock(this.path + '.lock');
      const prior = await this.read();
      if (prior.revision !== expected) return false;
      if (next.revision !== expected + 1) throw new Error('Revision mismatch');
      const raw = JSON.stringify(validRelationships(next));
      if (!await permit()) return 'denied';
      this.io.writeFileAtomic(this.path, raw, { preserveMode: true });
      committed();
      return true;
    } catch (cause) {
      throw new InfrastructureError('Relationship update failed', { cause });
    } finally {
      await held?.release();
    }
  }

  async read() {
    if (!this.path) throw new InfrastructureError('Relationships not configured');
    let raw;
    try {
      raw = this.io.readTextFromPath(this.path);
    } catch (cause) {
      if (cause.code === 'ENOENT') return { revision: 0, grants: [] };
      throw new InfrastructureError('Relationships unreadable', { cause });
    }
    try {
      return validRelationships(JSON.parse(raw));
    } catch (cause) {
      throw new InfrastructureError('Relationships corrupted', { cause });
    }
  }
}
