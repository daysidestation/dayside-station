import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

const LIFETIME_MS = 15 * 60_000;
const MAX_ATTEMPTS = 5;
const refuse = (code, message) => new ApplicationError(message, { code });

/** Same threshold as the live browser policy: a birth year alone proves adulthood only after 18 full years. */
const isKnownMinor = (birthyear, now) => birthyear != null
  && (!Number.isInteger(Number(birthyear)) || new Date(now).getUTCFullYear() - Number(birthyear) <= 18);

/**
 * One-time codes for claiming an installation that has no password yet.
 *
 * `prepare` runs from a local command, so issuing a code needs access to the
 * machine's data. HTTP only redeems. One code is live at a time; it names one
 * administrator, lasts 15 minutes and stops working after five wrong tries.
 */
export class SetupClaims {
  #store;
  #authentication;
  #clock;
  #queue = Promise.resolve();

  constructor({ store, authentication, clock = Date.now }) {
    if (typeof store?.read !== 'function' || typeof store?.write !== 'function') throw new Error('SetupClaims requires a store');
    this.#store = store;
    this.#authentication = authentication;
    this.#clock = clock;
  }

  async prepare({ username, profile, needsSetup }) {
    if (!needsSetup) throw refuse('setup_complete', 'Setup already complete');
    if (!username || !profile) throw refuse('unknown_username', 'No profile exists for that username');
    if (!(profile.roles || []).includes('sysadmin')) {
      throw refuse('administrator_required', 'The first account must have the sysadmin role in its profile');
    }
    if (isKnownMinor(profile.birthyear, this.#clock())) throw refuse('adult_required', 'The first administrator must be an adult');
    return this.#issue(username);
  }

  /** For an empty data folder: no profile exists yet, so the caller vouches for the state. */
  async prepareNew({ username, isOpen }) {
    if (!isOpen) throw refuse('setup_complete', 'This station already has data');
    return this.#issue(username);
  }

  async #issue(username) {
    const code = this.#authentication.createInviteToken().slice(0, 24);
    const digest = await this.#authentication.hashSecret(code);
    const expiresAt = this.#clock() + LIFETIME_MS;
    this.#store.write({ username, digest, expiresAt, attempts: 0 });
    return { username, code, expiresAt };
  }

  /**
   * Check the code, then run `establish`. It receives `confirm`, which must be
   * called after any slow work and immediately before writing the credential.
   */
  redeem({ username, code }, establish) {
    const run = this.#queue.then(() => this.#redeem({ username, code }, establish));
    this.#queue = run.catch(() => {});
    return run;
  }

  async #redeem({ username, code }, establish) {
    const claim = this.#store.read();
    if (!claim || claim.attempts >= MAX_ATTEMPTS) {
      throw refuse('no_live_code', 'There is no setup code to use. Create one on the machine running the station.');
    }
    const expired = () => refuse('expired_code', 'That setup code has expired. Create a new one.');
    if (claim.expiresAt <= this.#clock()) throw expired();
    // Count the try before the slow comparison, so a crash cannot refund it.
    const counted = { ...claim, attempts: claim.attempts + 1 };
    this.#store.write(counted);
    const matches = typeof code === 'string' && code.length <= 64
      && await this.#authentication.verifySecret(code.trim(), claim.digest);
    if (!matches || username !== claim.username) {
      throw refuse('invalid_code', 'That setup code does not match. Check the code and username.');
    }
    const result = await establish(() => {
      if (claim.expiresAt <= this.#clock()) throw expired();
      const current = this.#store.read();
      if (current?.digest !== counted.digest || current.attempts !== counted.attempts) {
        throw refuse('no_live_code', 'The setup code was replaced. Use the newest one.');
      }
    });
    this.#store.clear();
    return result;
  }
}
