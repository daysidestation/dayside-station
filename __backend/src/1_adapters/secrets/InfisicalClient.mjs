// __backend/src/1_adapters/secrets/InfisicalClient.mjs

/**
 * Minimal Infisical client: Universal Auth login, secret reads, folder
 * listing, and the writes the secrets provider needs (upsert, delete).
 *
 * Endpoints (self-hosted instance exposes both v3 and v4):
 *   POST   {domain}/api/v1/auth/universal-auth/login  {clientId, clientSecret} -> {accessToken}
 *   GET    {domain}/api/v3/secrets/raw/{name}?workspaceId=&environment=&secretPath=
 *   GET    {domain}/api/v4/secrets/{name}?projectId=&environment=&secretPath=   (fallback on 404)
 *   GET    {domain}/api/v3/secrets/raw?workspaceId=&environment=&secretPath=     (list; v4 fallback on 404)
 *   PATCH  {domain}/api/v3/secrets/raw/{name}   (update; POST same URL on 404 = create)
 *   DELETE {domain}/api/v3/secrets/raw/{name}   (404 = already gone)
 *   GET    {domain}/api/v1/folders?workspaceId=&environment=&path=
 *   POST   {domain}/api/v1/folders  {workspaceId, environment, name, path}
 *
 * Error text never carries a value:
 *   - login errors carry the HTTP status only (a server may echo the request);
 *   - read errors keep Infisical's `message` after redacting the client secret,
 *     the access token, every value named by a registered sensitive source, and
 *     any run of 32+ token characters (the shape of a device token or a JWT).
 */
export class InfisicalError extends Error {
  constructor(message, { status = null, step = null, reason = null } = {}) {
    super(message);
    this.name = 'InfisicalError';
    this.status = status;
    this.step = step;
    /** 'folder_missing' when a write's folder does not exist */
    this.reason = reason;
  }
}

const LONG_TOKEN = /[A-Za-z0-9_\-.+/=]{32,}/g;
const MIN_REDACT_LENGTH = 6;

/** https only, except a loopback host (a local test instance). */
export function isAllowedInfisicalDomain(domain) {
  let url;
  try { url = new URL(String(domain)); } catch { return false; }
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname);
}

export class InfisicalClient {
  #domain;
  #clientId;
  #clientSecret;
  #projectId;
  #environment;
  #fetch;
  #accessToken = null;
  #sensitiveSources = [];

  /**
   * @param {object} opts
   * @param {string} opts.domain - e.g. https://secrets.example.net (no trailing slash needed)
   * @param {string} opts.clientId
   * @param {string} opts.clientSecret
   * @param {string} opts.projectId
   * @param {string} [opts.environment='prod']
   * @param {Function} [opts.fetch=globalThis.fetch]
   */
  constructor({ domain, clientId, clientSecret, projectId, environment = 'prod', fetch: fetchImpl } = {}) {
    if (!domain || !clientId || !clientSecret || !projectId) {
      throw new InfisicalError('InfisicalClient requires domain, clientId, clientSecret and projectId', { step: 'construct' });
    }
    if (!isAllowedInfisicalDomain(domain)) {
      throw new InfisicalError('INFISICAL_DOMAIN must be an https URL (http only for localhost)', { step: 'construct' });
    }
    this.#domain = String(domain).replace(/\/+$/, '');
    this.#clientId = clientId;
    this.#clientSecret = clientSecret;
    this.#projectId = projectId;
    this.#environment = environment;
    this.#fetch = fetchImpl ?? globalThis.fetch;
  }

  get domain() { return this.#domain; }
  get environment() { return this.#environment; }

  /** @param {() => Iterable<string>} source - values that must never appear in an error */
  addSensitiveSource(source) {
    if (typeof source === 'function') this.#sensitiveSources.push(source);
  }

  redact(text) {
    let out = String(text ?? '');
    const values = [this.#clientSecret, this.#accessToken];
    for (const source of this.#sensitiveSources) {
      try { for (const v of source() ?? []) values.push(v); } catch { /* a broken source redacts nothing extra */ }
    }
    for (const v of values) {
      if (typeof v === 'string' && v.length >= MIN_REDACT_LENGTH) out = out.split(v).join('[redacted]');
    }
    return out.replace(LONG_TOKEN, '[redacted]');
  }

  async #json(res) {
    try { return await res.json(); } catch { return null; }
  }

  async #readFailure(res) {
    const body = await this.#json(res);
    // Redact the whole message first: a value straddling the cut must not leave its prefix.
    const msg = typeof body?.message === 'string' ? this.redact(body.message).slice(0, 200) : '';
    return new InfisicalError(`read failed: HTTP ${res.status}${msg ? ` ${msg}` : ''}`, { status: res.status, step: 'read' });
  }

  async login({ signal } = {}) {
    this.#accessToken = null;
    const res = await this.#fetch(`${this.#domain}/api/v1/auth/universal-auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: this.#clientId, clientSecret: this.#clientSecret }),
      signal,
    });
    // Status only: a login error body may echo what was sent.
    if (!res.ok) throw new InfisicalError(`login failed: HTTP ${res.status}`, { status: res.status, step: 'login' });
    const body = await this.#json(res);
    if (!body?.accessToken) throw new InfisicalError('login failed: no accessToken in response', { step: 'login' });
    this.#accessToken = body.accessToken;
  }

  async #read({ path, name, signal }) {
    const headers = { Authorization: `Bearer ${this.#accessToken}` };
    const enc = encodeURIComponent(name);
    const v3 = new URLSearchParams({ workspaceId: this.#projectId, environment: this.#environment, secretPath: path });
    let res = await this.#fetch(`${this.#domain}/api/v3/secrets/raw/${enc}?${v3}`, { headers, signal });
    if (res.status === 404) {
      // Either the route is gone (newer instance) or the secret is missing; v4 answers both.
      const v4 = new URLSearchParams({ projectId: this.#projectId, environment: this.#environment, secretPath: path });
      res = await this.#fetch(`${this.#domain}/api/v4/secrets/${enc}?${v4}`, { headers, signal });
    }
    return res;
  }

  /**
   * Run one request with a valid access token. A 401 on a token from an
   * earlier login (expired or revoked) clears it, logs in again and retries once.
   * @param {(headers: object) => Promise<Response>} send
   */
  async #authorized(send, signal) {
    let freshLogin = false;
    if (!this.#accessToken) { await this.login({ signal }); freshLogin = true; }
    let res = await send({ Authorization: `Bearer ${this.#accessToken}` });
    if (res.status === 401 && !freshLogin) {
      this.#accessToken = null;
      await this.login({ signal });
      res = await send({ Authorization: `Bearer ${this.#accessToken}` });
    }
    return res;
  }

  async #failure(res, step, extraSensitive = []) {
    const body = await this.#json(res);
    let raw = typeof body?.message === 'string' ? body.message : '';
    // The value being written is redacted whatever its length. Redaction runs
    // on the whole message, then it is cut: a value straddling the cut must
    // not leave its prefix behind.
    for (const v of extraSensitive) if (typeof v === 'string' && v) raw = raw.split(v).join('[redacted]');
    const msg = this.redact(raw).slice(0, 200);
    return new InfisicalError(`${step} failed: HTTP ${res.status}${msg ? ` ${msg}` : ''}`, { status: res.status, step });
  }

  #scope(path) {
    return { workspaceId: this.#projectId, environment: this.#environment, secretPath: path };
  }

  /**
   * Every secret in one folder (not recursive).
   * @returns {Promise<Array<{name: string, value: string}>>}
   */
  async listSecrets({ path = '/', signal } = {}) {
    const res = await this.#authorized(async (headers) => {
      const v3 = new URLSearchParams(this.#scope(path));
      let r = await this.#fetch(`${this.#domain}/api/v3/secrets/raw?${v3}`, { headers, signal });
      if (r.status === 404) {
        const v4 = new URLSearchParams({ projectId: this.#projectId, environment: this.#environment, secretPath: path });
        r = await this.#fetch(`${this.#domain}/api/v4/secrets?${v4}`, { headers, signal });
      }
      return r;
    }, signal);
    if (!res.ok) throw await this.#failure(res, 'list');
    const body = await this.#json(res);
    if (!Array.isArray(body?.secrets)) throw new InfisicalError('list failed: response has no secrets array', { step: 'list' });
    return body.secrets
      .filter((x) => typeof x?.secretKey === 'string' && typeof x?.secretValue === 'string')
      .map((x) => ({ name: x.secretKey, value: x.secretValue }));
  }

  /** Create or update one secret. */
  async upsertSecret({ path = '/', name, value, signal } = {}) {
    const url = `${this.#domain}/api/v3/secrets/raw/${encodeURIComponent(name)}`;
    const body = JSON.stringify({ ...this.#scope(path), secretValue: value, type: 'shared' });
    const send = (method) => (headers) => this.#fetch(url, {
      method, headers: { ...headers, 'Content-Type': 'application/json' }, body, signal,
    });
    let res = await this.#authorized(send('PATCH'), signal);
    if (res.status === 404) {
      res = await this.#authorized(send('POST'), signal);
      // PATCH 404 = no such secret; a create that 404s too has no folder to land in.
      if (res.status === 404) {
        const err = await this.#failure(res, 'write', [value]);
        err.reason = 'folder_missing';
        throw err;
      }
    }
    if (!res.ok) throw await this.#failure(res, 'write', [value]);
  }

  /** Create one folder (e.g. /user_bob for a first credential). */
  async createFolder({ name, path = '/', signal } = {}) {
    const body = JSON.stringify({ workspaceId: this.#projectId, environment: this.#environment, name, path });
    const res = await this.#authorized((headers) => this.#fetch(`${this.#domain}/api/v1/folders`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body, signal,
    }), signal);
    if (!res.ok) throw await this.#failure(res, 'folder create');
  }

  /** Delete one secret; a missing secret counts as deleted. */
  async deleteSecret({ path = '/', name, signal } = {}) {
    const url = `${this.#domain}/api/v3/secrets/raw/${encodeURIComponent(name)}`;
    const body = JSON.stringify({ ...this.#scope(path), type: 'shared' });
    const res = await this.#authorized((headers) => this.#fetch(url, {
      method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' }, body, signal,
    }), signal);
    if (res.status === 404) return;
    if (!res.ok) throw await this.#failure(res, 'delete');
  }

  /** @returns {Promise<string[]>} folder names directly under `path` */
  async listFolders({ path = '/', signal } = {}) {
    const q = new URLSearchParams({ workspaceId: this.#projectId, environment: this.#environment, path });
    const res = await this.#authorized((headers) => this.#fetch(`${this.#domain}/api/v1/folders?${q}`, { headers, signal }), signal);
    if (!res.ok) throw await this.#failure(res, 'folders');
    const body = await this.#json(res);
    if (!Array.isArray(body?.folders)) throw new InfisicalError('folders failed: response has no folders array', { step: 'folders' });
    return body.folders.map((f) => f?.name).filter((n) => typeof n === 'string');
  }

  /**
   * Read one secret's raw value. A 401 on a token from an earlier login (it
   * expired, or was revoked) clears it, logs in again and reads once more.
   * @param {object} opts
   * @param {string} opts.path - folder, e.g. /home/dayside-android
   * @param {string} opts.name - secret key
   * @returns {Promise<string>}
   */
  async getSecretValue({ path = '/', name, signal } = {}) {
    let freshLogin = false;
    if (!this.#accessToken) { await this.login({ signal }); freshLogin = true; }
    let res = await this.#read({ path, name, signal });
    if (res.status === 401 && !freshLogin) {
      this.#accessToken = null;
      await this.login({ signal });
      res = await this.#read({ path, name, signal });
    }
    if (!res.ok) throw await this.#readFailure(res);

    const body = await this.#json(res);
    const value = body?.secret?.secretValue;
    if (typeof value !== 'string') throw new InfisicalError('read failed: response has no secret.secretValue', { step: 'read' });
    return value;
  }
}

export default InfisicalClient;
