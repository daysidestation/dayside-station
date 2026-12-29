import * as FileIO from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { IRelationshipStore } from '../application/ports/IRelationshipStore.mjs';
import { validRelationships } from '../domain/InstructionScope.mjs';

export class RelationshipStore extends IRelationshipStore {
  constructor({ path, io = FileIO }) {
    super();
    Object.assign(this, { path, io });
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
