import path from 'node:path';
import { isMap, parseDocument } from 'yaml';
import { deleteFileStrict, fileExists, readTextFromPath, writeBinaryAtomic } from '#system/utils/FileIO.mjs';
import { conflict, SetupProblem, unavailable } from '#shared-contracts/setupProblems.mjs';

const SERVICES = 'system/config/services.yml';

/**
 * A service's address (services.yml) and credential (the secrets provider),
 * where the server reads them at boot.
 *
 * Only a plain connection is edited: one address, and a credential holding only
 * a token. Anything fuller was set up by hand for a reason this cannot know.
 */
export class YamlServiceConnectionStore {
  #config;
  #householdId;
  #file;

  constructor({ configService, householdId }) {
    this.#config = configService;
    this.#householdId = householdId;
    this.#file = path.join(configService.getDataDir(), SERVICES);
  }

  read(service) {
    const raw = fileExists(this.#file) ? readTextFromPath(this.#file) : null;
    const document = this.#parse(raw);
    const entry = document.toJS()?.[service] ?? null;
    const auth = this.#config.getHouseholdAuth(service, this.#householdId) ?? null;
    const env = this.#config.getEnv();
    const names = Object.keys(entry ?? {});
    const plain = (entry === null || (names.length === 1 && [env, 'default'].includes(names[0])))
      && (auth === null || (Object.keys(auth).length === 1 && typeof auth.token === 'string'))
      && !fileExists(this.#file.replace(/\.yml$/, '.yaml'));
    return {
      raw, auth, document, name: names[0] ?? 'default',
      url: entry?.[env] ?? entry?.default ?? null,
      credential: auth?.token ?? null,
      refusal: !plain ? 'managed_elsewhere'
        : this.#config.canCommitHouseholdAuth(service, this.#householdId) ? null : 'unsupported_provider',
    };
  }

  /** `read`, for a change: refuses a connection that is not edited here. */
  open(service) {
    const connection = this.read(service);
    if (!connection.refusal) return connection;
    throw new SetupProblem(409, connection.refusal, connection.refusal === 'managed_elsewhere'
      ? 'This connection was set up by hand. Change it in the settings files.'
      : 'This station keeps its credentials in a secret store that cannot be changed here.');
  }

  /**
   * `before` comes from `open`. `next` is `{ url, credential }`, or null to
   * disconnect. A failure puts back what was there.
   */
  write(service, before, next) {
    const current = this.open(service);
    if (current.raw !== before.raw || current.credential !== before.credential) conflict('url');
    const { document } = current;
    if (next) document.setIn([service, current.name], next.url);
    else document.delete(service);
    const empty = !next && isMap(document.contents) && document.contents.items.length === 0;
    try {
      if (next || current.url !== null) this.#save(empty ? '{}\n' : document.toString({ lineWidth: 0 }));
      const saved = this.#config.commitHouseholdAuth(
        service, current.auth, next ? { token: next.credential } : null, this.#householdId,
      );
      if (saved === false) throw new Error('The credential changed while it was being saved');
    } catch {
      this.#save(current.raw);
      unavailable();
    }
  }

  #parse(raw) {
    const document = parseDocument(raw ?? '');
    if (document.errors.length || (document.contents && !isMap(document.contents))) unavailable();
    return document;
  }

  #save(text) {
    if (text !== null) writeBinaryAtomic(this.#file, Buffer.from(text), { durable: true });
    else if (fileExists(this.#file)) deleteFileStrict(this.#file);
  }
}
