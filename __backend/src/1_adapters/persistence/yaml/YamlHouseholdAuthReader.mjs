/**
 * A household credential read fresh, not from the copy cached at start: a token
 * check that missed asks again, so a rotated token works without a restart. The
 * secrets provider decides where it comes from (a file, an encrypted file or
 * Infisical) and whether a refresh is needed.
 * Null when it cannot be read (the caller keeps what it had).
 *
 * Layer: ADAPTER (1_adapters/persistence/yaml).
 *
 * @module adapters/persistence/yaml/YamlHouseholdAuthReader
 */

const SAFE_REF = /^[A-Za-z0-9_-]{1,64}$/;

export class YamlHouseholdAuthReader {
  #configService;

  /** @param {{configService:{refreshHouseholdAuth:Function,getHouseholdAuth:Function}}} deps */
  constructor({ configService } = {}) {
    if (typeof configService?.getHouseholdAuth !== 'function') {
      throw new TypeError('YamlHouseholdAuthReader requires configService');
    }
    this.#configService = configService;
  }

  /** @param {string} ref credential name (e.g. "dayside-android") */
  read(ref) {
    if (!SAFE_REF.test(String(ref))) return null;
    try {
      // The caller is synchronous, so a refresh that returns a promise runs behind
      // this answer (the value in effect now); the next read sees what it fetched.
      this.#configService.refreshHouseholdAuth?.(ref)?.catch?.(() => {});
      return this.#configService.getHouseholdAuth(ref) ?? null;
    } catch {
      return null;
    }
  }
}

export default YamlHouseholdAuthReader;
