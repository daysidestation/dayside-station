export class NfcUsage {
  constructor({ store, tags, logger = console, clock = Date.now }) {
    Object.assign(this, { store, tags, logger, clock });
  }

  usageFor(uid) {
    return this.store.usageFor(uid);
  }

  async recordUse({ uid, eventId, reader, outcome, atMs = this.clock(), kind }) {
    try {
      kind ??= this.tags.describeNfcTag(uid).kind;
      await this.store.recordUse({ uid, eventId, reader, outcome, atMs, kind });
    } catch {
      this.logger.warn?.('nfc.usage.write_failed');
    }
  }
}
