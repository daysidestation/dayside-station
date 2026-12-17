const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TTL_MS = 1_000;
const MAX_TTL_MS = 600_000;

/**
 * The tablet's repair lease (its control API, `/doctor/lease`). One lease per tablet;
 * the doctor owns it. The supervisor takes `backend-link` or `backend-speaker` before a
 * rung so the tablet's own doctor and a person at the panel do not repair at the same
 * time. Never throws: every outcome is a value.
 *
 * - `take`: `{ok:true, lease}`, `{ok:false, busy:true, lease}` when another owner holds
 *   it (409), `{ok:false, unsupported:true}` on a payload without the endpoint (404), or
 *   `{ok:false, error}` when the tablet could not be asked.
 * - `release`: `{ok:true, released}`; `released:false` means the lease was no longer ours.
 * - `read`: `GET /doctor`'s `lease` field. `supported` is false when the answer has no
 *   `lease` key (an older payload), null when the tablet could not be asked.
 */
export class PianoBridgeLeaseAdapter {
  #baseUrl; #fetchImpl; #timeoutMs; #headers;

  constructor({ bridgeUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {} } = {}) {
    if (!bridgeUrl) throw new Error('PianoBridgeLeaseAdapter requires bridgeUrl');
    this.#baseUrl = bridgeUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '');
    this.#fetchImpl = fetchImpl;
    this.#timeoutMs = timeoutMs;
    this.#headers = headers;
  }

  async take(owner, ttlMs, rung) {
    const ttl = Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, Math.round(Number(ttlMs) || 0)));
    const q = new URLSearchParams({ owner: String(owner), ttlMs: String(ttl) });
    if (rung) q.set('rung', String(rung));
    const r = await this.#post(`/doctor/lease?${q}`);
    if (r.status === 404) return { ok: false, unsupported: true };
    if (r.status === 409) return { ok: false, busy: true, lease: r.body?.lease ?? null };
    if (!r.ok || r.body?.ok === false) return { ok: false, error: r.error ?? String(r.body?.error ?? 'refused') };
    return { ok: true, lease: r.body?.lease ?? null, ttlMs: ttl, ...(r.body?.preempted ? { preempted: r.body.preempted } : {}) };
  }

  async release(owner) {
    const r = await this.#post(`/doctor/lease/release?${new URLSearchParams({ owner: String(owner) })}`);
    if (r.status === 404) return { ok: false, unsupported: true };
    if (!r.ok) return { ok: false, error: r.error ?? `HTTP ${r.status}` };
    return { ok: true, released: r.body?.released === true };
  }

  async read() {
    try {
      const res = await this.#fetchImpl(`${this.#baseUrl}/doctor`, {
        redirect: 'error', method: 'GET', headers: { ...this.#headers }, signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (!res?.ok) return { supported: null, lease: null };
      const body = await res.json();
      if (!body || !Object.hasOwn(body, 'lease')) return { supported: false, lease: null };
      return { supported: true, lease: body.lease ?? null };
    } catch {
      return { supported: null, lease: null };
    }
  }

  async #post(path) {
    try {
      const res = await this.#fetchImpl(`${this.#baseUrl}${path}`, {
        redirect: 'error', method: 'POST', headers: { ...this.#headers }, signal: AbortSignal.timeout(this.#timeoutMs),
      });
      const body = await res.json().catch(() => ({}));
      return { ok: !!res?.ok, status: res?.status, body, error: res?.ok ? null : `HTTP ${res?.status ?? 'error'}` };
    } catch (err) {
      return { ok: false, status: null, body: {}, error: String(err?.message ?? err) };
    }
  }
}

export default PianoBridgeLeaseAdapter;
