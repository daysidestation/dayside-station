import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { createDefaultAuthenticationConfiguration } from './defaultAuthenticationConfiguration.mjs';
import { assertUsablePassword } from './passwordRule.mjs';

const invalid = (field, message) => { throw new ApplicationError(message, { code: 'invalid_input', field }); };
const USERNAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function text(value, field, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100 || /\p{Cc}/u.test(value)) invalid(field, `Enter ${label}`);
  return value.trim();
}

/** Creates the first household and its administrator in an empty data folder. */
export class HouseholdSetup {
  #files;
  #claims;
  #authentication;
  #clock;

  /** @param {{ files: { isEmpty(): boolean, publish(household: object): void }, setupClaims: object, authentication: object, clock?: () => number }} deps */
  constructor({ files, setupClaims, authentication, clock = Date.now }) {
    this.#files = files;
    this.#claims = setupClaims;
    this.#authentication = authentication;
    this.#clock = clock;
  }

  isOpen() { return this.#files.isEmpty(); }

  /** Runs from the local setup command, never from HTTP. */
  prepare(username) {
    if (typeof username !== 'string' || !USERNAME.test(username)) {
      invalid('username', 'Choose a username of lowercase letters, numbers, - or _ (32 at most)');
    }
    return this.#claims.prepareNew({ username, isOpen: this.isOpen() });
  }

  async create(body = {}) {
    if (!this.isOpen()) throw this.#closed();
    const { username, code, password } = body;
    const birthyear = body.birthyear;
    const year = new Date(this.#clock()).getUTCFullYear();
    if (!Number.isInteger(birthyear) || birthyear < 1900 || birthyear > year) invalid('birthyear', 'Enter a birth year');
    if (year - birthyear <= 18) throw new ApplicationError('The first administrator must be an adult', { code: 'adult_required' });
    const household = {
      username, birthyear,
      displayName: text(body.displayName, 'displayName', 'a name'),
      householdName: text(body.householdName, 'householdName', 'a household name'),
      timezone: text(body.timezone, 'timezone', 'a time zone'),
    };
    try { new Intl.DateTimeFormat('en', { timeZone: household.timezone }); }
    catch { invalid('timezone', 'Enter a time zone such as America/Chicago'); }
    assertUsablePassword(password);

    return this.#claims.redeem({ username, code }, async confirm => {
      const passwordDigest = await this.#authentication.hashSecret(password);
      // Hashing yields. A backup may have been copied in meanwhile.
      confirm();
      if (!this.isOpen()) throw this.#closed();
      this.#files.publish({
        ...household, passwordDigest,
        authenticationConfiguration: createDefaultAuthenticationConfiguration(this.#authentication.createJwtSecret()),
      });
      return { username };
    });
  }

  #closed() { return new ApplicationError('This station already has data', { code: 'setup_complete' }); }
}
