// One household per store. read returns the aggregate or null on absence.
// save must check the edit revision again at the point of replacement.
export class IProgramStore {
  async list() { throw new Error('IProgramStore.list must be implemented'); }
  async read({ id }) { throw new Error('IProgramStore.read must be implemented'); }
  async save(program, expectedRevision) { throw new Error('IProgramStore.save must be implemented'); }
}
