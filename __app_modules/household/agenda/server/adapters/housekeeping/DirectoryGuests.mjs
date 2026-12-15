/**
 * `ctx.people` for housekeeping steps, over the household people directory:
 * `createGuest({householdId, name}) -> {id, created}`. The directory's create is
 * idempotent by name (an active guest of that name is returned as it is), so a
 * step re-run after a crash finds the guest it made before.
 */
export class DirectoryGuests {
  constructor({ directory }) {
    if (typeof directory?.createGuest !== 'function' || typeof directory?.revision !== 'function') {
      throw new Error('People directory with guest creation required');
    }
    this.directory = directory;
  }

  async createGuest({ householdId, name }) {
    const expectedRevision = await this.directory.revision({ householdId });
    const written = await this.directory.createGuest({ householdId, input: { name }, expectedRevision });
    return { id: written.id, created: written.created === true };
  }
}
