import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createHardLinkAsync, deleteFileStrict, readTextFromPathAsync, writeFileAtomic } from '#system/utils/FileIO.mjs';

/** The base directory belongs to one household. Publish a complete record without replacing a concurrent winner. */
export class WeekTermsStore {
  constructor(directory) { this.directory = directory; }

  async read(week) {
    try {
      const record = JSON.parse(await readTextFromPathAsync(path.join(this.directory, week + '.json')));
      if (!record) throw new Error('Empty week terms record');
      return record;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async createOnce(terms) {
    const file = path.join(this.directory, terms.week + '.json');
    const staging = file + '.' + randomUUID();
    writeFileAtomic(staging, JSON.stringify(terms));
    try {
      await createHardLinkAsync(staging, file);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      deleteFileStrict(staging, { durable: true });
    }
    return this.read(terms.week);
  }
}
