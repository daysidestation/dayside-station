import { invalid, SetupProblem } from '#shared-contracts/setupProblems.mjs';

/**
 * Connects the household's own media services. A credential is saved only after
 * the service accepts it, and is never returned.
 *
 * The server reads its services at boot, so a change says `restartRequired`
 * until the running station uses what is saved.
 */
export class ServiceConnections {
  #readers;
  #store;
  #running;

  /** @param {{ readers: Object<string, {verify: Function}>, store: Object }} deps */
  constructor({ readers, store }) {
    this.#readers = readers;
    this.#store = store;
    this.#running = new Map(Object.keys(readers).map(provider => {
      try {
        const { url, credential } = store.read(provider);
        return [provider, { url, credential }];
      } catch {
        return [provider, {}]; // Unreadable settings must not stop the station; status reports them.
      }
    }));
  }

  /** Reads the saved connection and, when there is one, asks the service about it. */
  async status(provider) {
    this.#reader(provider);
    const saved = this.#store.read(provider);
    const result = { url: saved.url, editable: saved.refusal === null, ...(saved.refusal && { reason: saved.refusal }), ...this.#restart(provider, saved) };
    if (!saved.url && !saved.credential) return { ...result, status: 'unconfigured' };
    if (!saved.url || !saved.credential) return { ...result, status: 'action_required' };
    try {
      const { libraries } = await this.#reader(provider).verify(saved);
      return { ...result, status: 'verified', ...(libraries && { libraries }) };
    } catch (error) {
      if (!(error instanceof SetupProblem)) throw error;
      return { ...result, status: error.code === 'service_unavailable' ? 'unavailable' : 'action_required' };
    }
  }

  /** Asks the service. Saves nothing. */
  async test(provider, input) {
    return { status: 'verified', ...await this.#verify(provider, input) };
  }

  async connect(provider, input, authorize) {
    this.#reader(provider);
    const before = this.#store.open(provider);
    const { url, libraries } = await this.#verify(provider, input);
    await authorize();
    this.#store.write(provider, before, { url, credential: input.credential });
    return {
      status: 'verified', url, ...(libraries && { libraries }),
      editable: true, ...this.#restart(provider, this.#store.read(provider)),
    };
  }

  async disconnect(provider, { confirm } = {}) {
    this.#reader(provider);
    if (confirm !== true) invalid('confirm');
    const before = this.#store.open(provider);
    if (before.url || before.credential) this.#store.write(provider, before, null);
    return { status: 'unconfigured', url: null, editable: true, ...this.#restart(provider, this.#store.read(provider)) };
  }

  #reader(provider) {
    if (!Object.hasOwn(this.#readers, provider)) throw new SetupProblem(404, 'unknown_provider', 'This service cannot be connected here.');
    return this.#readers[provider];
  }

  #verify(provider, { url, credential } = {}) {
    const reader = this.#reader(provider);
    if (typeof credential !== 'string' || !/^[!-~]{1,2048}$/.test(credential)) invalid('credential');
    return reader.verify({ url, credential });
  }

  #restart(provider, saved) {
    const running = this.#running.get(provider);
    return { restartRequired: running.url !== saved.url || running.credential !== saved.credential };
  }
}
