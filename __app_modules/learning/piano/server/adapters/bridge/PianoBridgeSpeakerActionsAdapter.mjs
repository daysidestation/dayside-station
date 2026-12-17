const DEFAULT_TIMEOUT_MS = 10_000;

const leaseQuery = (lease, lead) => (lease ? `${lead}lease=${encodeURIComponent(lease)}` : '');

/**
 * The tablet app's speaker-repair endpoints (its control API), used by the supervisor's
 * speaker ladder. Never throws: every outcome is `{ok, error}`, because a failed
 * rung is a normal step on the ladder, not an exception.
 */
export class PianoBridgeSpeakerActionsAdapter {
  #baseUrl; #fetchImpl; #timeoutMs; #headers;

  /** `headers` go on every request: the DaysideStation Android app's control API needs its token header. */
  constructor({ bridgeUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {} } = {}) {
    if (!bridgeUrl) throw new Error('PianoBridgeSpeakerActionsAdapter requires bridgeUrl');
    this.#baseUrl = bridgeUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '');
    this.#fetchImpl = fetchImpl;
    this.#timeoutMs = timeoutMs;
    this.#headers = headers;
  }

  /** `lease` is the owner the call runs under (`lease=` on the guarded tablet routes). */
  a2dpReconnect({ lease = null } = {}) { return this.#post(`/speaker/reconnect${leaseQuery(lease, '?')}`); }

  bluetoothCycle(settleMs, { lease = null } = {}) {
    return this.#post(`/speaker/bt-cycle?settleMs=${Math.max(0, Math.round(Number(settleMs) || 0))}${leaseQuery(lease, '&')}`);
  }

  /**
   * Readiness check: does the bridge carry the repair endpoints? A GET answers
   * "POST only" when they exist and 404 on an older payload. The DaysideStation
   * Android app answers such a GET with 405 `method_not_allowed`, which also
   * means the route exists.
   * @returns {Promise<{present: boolean|null}>} null when the bridge could not be asked
   */
  async probeEndpoints() {
    try {
      for (const path of ['/speaker/reconnect', '/speaker/bt-cycle']) {
        const r = await this.#fetchImpl(`${this.#baseUrl}${path}`, { redirect: 'error', method: 'GET', headers: { ...this.#headers }, signal: AbortSignal.timeout(this.#timeoutMs) });
        if (r?.status === 404) return { present: false };
        if (!r?.ok && r?.status !== 405) return { present: null };
      }
      return { present: true };
    } catch {
      return { present: null };
    }
  }

  async #post(path) {
    try {
      const res = await this.#fetchImpl(`${this.#baseUrl}${path}`, {
        redirect: 'error', method: 'POST',
        headers: { ...this.#headers },
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (res?.status === 404) return { ok: false, error: 'endpoint-missing' };
      if (res?.status === 409) {
        const held = await res.json().catch(() => ({}));
        return { ok: false, error: 'busy', busy: true, lease: held?.lease ?? null };
      }
      if (!res?.ok) return { ok: false, error: `HTTP ${res?.status ?? 'error'}` };
      const body = await res.json().catch(() => ({}));
      return body?.ok === false ? { ok: false, error: String(body.error ?? 'refused') } : { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err) };
    }
  }
}

export default PianoBridgeSpeakerActionsAdapter;
