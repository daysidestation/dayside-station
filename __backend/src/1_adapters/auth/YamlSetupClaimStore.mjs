import { InfrastructureError } from '#system/utils/errors/index.mjs';

const path = 'auth/setup-claim';
const schema = 'setup-claim/v1';
const whole = value => Number.isSafeInteger(value) && value >= 0;

/** The single live setup claim. Only a digest of the code is stored. */
export class YamlSetupClaimStore {
  constructor({ dataService }) { this.data = dataService.system; }

  read() {
    try {
      const { found, value } = this.data.readStrictEntry(path);
      if (!found) return null;
      if (value?.schema !== schema) throw new Error('Invalid setup claim');
      if (value.claim === null) return null;
      const { username, digest, expiresAt, attempts } = value.claim ?? {};
      if (typeof username !== 'string' || !username || typeof digest !== 'string' || !digest
        || !whole(expiresAt) || !whole(attempts)) throw new Error('Invalid setup claim');
      return { username, digest, expiresAt, attempts };
    } catch (cause) {
      throw new InfrastructureError('Setup code records unavailable', { code: 'store_unreadable', cause });
    }
  }

  write(claim) {
    if (!this.data.writeAtomic(path, { schema, claim })) {
      throw new InfrastructureError('Setup code could not be saved', { code: 'store_unreadable' });
    }
  }

  clear() { this.write(null); }
}
