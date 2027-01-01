const DEFAULT_TIMEOUT_MS = 10_000;
/** After the radio comes back, Android needs a moment before a MIDI connect can work. */
const RADIO_ON_SETTLE_MS = 8_000;
/** The loopback probe waits 1.5 s for the echo on the tablet. */
/** The tablet doctor's verdict when it cannot reach the MIDI adapter. */
const ADAPTER_UNREACHABLE = 'jamcorder-unreachable';
const LOOPBACK_TIMEOUT_MS = 20_000;

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The settings that say which device the MIDI link uses and whether it runs. */
const LINK_KEYS = Object.freeze(['midi.targetMac', 'midi.targetName', 'midi.enabled']);

function sameValue(key, a, b) {
  if (key === 'midi.targetMac') return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
  return a === b;
}

/**
 * The tablet app's MIDI-link endpoints (its control API), used by the supervisor's
 * link recovery: cycle the tablet's Bluetooth radio and reconnect MIDI, probe the
 * echo, and read whether someone is playing. Never throws: every outcome is a value.
 *
 * The cycle is the one that cured a one-way link by hand on 2026-12-09:
 * POST /bluetooth/power off, wait, on, wait, POST /connect.
 */
export class PianoBridgeLinkActionsAdapter {
  #baseUrl; #fetchImpl; #timeoutMs; #headers; #sleep;

  constructor({ bridgeUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, sleep = realSleep } = {}) {
    if (!bridgeUrl) throw new Error('PianoBridgeLinkActionsAdapter requires bridgeUrl');
    this.#baseUrl = bridgeUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '');
    this.#fetchImpl = fetchImpl;
    this.#timeoutMs = timeoutMs;
    this.#headers = headers;
    this.#sleep = sleep;
  }

  /**
   * @param {number} settleMs
   * @param {{lease?: string}} [opts] - the lease owner this cycle runs under; passed as `lease=` on the guarded calls
   * @returns {Promise<{ok:boolean, error:string|null, busy?:boolean, lease?:Object|null}>}
   *   `busy` when another owner holds the tablet's repair lease (HTTP 409)
   */
  async linkCycle(settleMs, { lease = null } = {}) {
    const q = lease ? `?lease=${encodeURIComponent(lease)}` : '';
    const fail = (stage, r) => (r.busy
      ? { ok: false, error: `${stage}: busy`, busy: true, lease: r.lease ?? null }
      : { ok: false, error: `${stage}: ${r.error}` });
    const off = await this.#post(`/bluetooth/power${q}`, { enabled: false });
    if (!off.ok) return fail('radio off', off);
    await this.#sleep(Math.max(0, Number(settleMs) || 0));
    // Once the radio is off it must come back on, whatever else fails.
    let on = await this.#post(`/bluetooth/power${q}`, { enabled: true });
    if (!on.ok && !on.busy) { await this.#sleep(2_000); on = await this.#post(`/bluetooth/power${q}`, { enabled: true }); }
    if (!on.ok) return fail('radio on', on);
    await this.#sleep(RADIO_ON_SETTLE_MS);
    const connect = await this.#post(`/connect${q}`);
    return connect.ok ? { ok: true, error: null } : fail('connect', connect);
  }

  /** A fresh echo probe. @returns {Promise<{echoed:boolean|null, rttMs:number|null, error:string|null}>} */
  async probeEcho() {
    const r = await this.#post('/loopback', undefined, LOOPBACK_TIMEOUT_MS);
    if (!r.ok) return { echoed: null, rttMs: null, error: r.error };
    const echoed = r.body?.echoed;
    return { echoed: typeof echoed === 'boolean' ? echoed : null, rttMs: r.body?.rttMs ?? null, error: null };
  }

  /**
   * Is the piano in use? Keys reached the bridge since the doctor's last check, or the
   * app is playing a take. Unknown reads as busy: a disruptive rung must not guess.
   * The tablet leaves its doctor's own probe echoes out of the byte count, so an empty room reads 0.
   * @returns {Promise<{busy:boolean, known:boolean, doctorFixing:boolean, verdict:string|null, adapterDown:boolean|null}>}
   */
  async activity() {
    try {
      const [doctor, status] = await Promise.all([this.#get('/doctor'), this.#get('/status')]);
      const bytes = doctor?.check?.bytesInSinceLast;
      // No sequencer block (a payload that moved it) is unknown, never "not playing".
      const seq = status?.seq && typeof status.seq === 'object' ? status.seq : null;
      const playing = seq ? seq.playing === true || seq.state === 'playing' : null;
      // The tablet's own doctor may be mid-ladder; two radio bounces at once fight.
      const doctorFixing = doctor?.fixing != null;
      // The doctor's latest verdict, e.g. `piano-silent`: the piano takes the probe and sends nothing back.
      const verdict = typeof doctor?.check?.verdict === 'string' ? doctor.check.verdict : null;
      // The MIDI adapter itself does not answer: hung, unpowered or off the network.
      const adapterDown = verdict === null ? null : verdict === ADAPTER_UNREACHABLE;
      if (typeof bytes !== 'number') return { busy: true, known: false, doctorFixing, verdict, adapterDown };
      return { busy: bytes > 0 || playing !== false, known: true, doctorFixing, verdict, adapterDown };
    } catch {
      return { busy: true, known: false, doctorFixing: false, verdict: null, adapterDown: null };
    }
  }

  /**
   * Is the MIDI link pointed somewhere other than the device file says? The tablet's
   * /settings reports each value with its default, the device file's value. Someone at
   * the maintenance panel pointed MIDI at a gamepad, then at the speaker, and turned it
   * off (2026-12-09): no radio or power rung can fix that.
   * @returns {Promise<{known:boolean, drift:Array<{key:string, value:*, default:*}>}>}
   */
  async linkConfig() {
    try {
      const body = await this.#get('/settings');
      const drift = [];
      for (const s of Array.isArray(body?.settings) ? body.settings : []) {
        if (!LINK_KEYS.includes(s?.key) || s.overridden !== true) continue;
        const def = s.default;
        // An empty default is no device-file value to go back to.
        if (def === undefined || def === null || def === '') continue;
        if (!sameValue(s.key, s.value, def)) drift.push({ key: s.key, value: s.value, default: def });
      }
      return { known: true, drift };
    } catch {
      return { known: false, drift: [] };
    }
  }

  /** Put the drifted keys back to their device-file values, then reconnect MIDI. */
  async restoreLinkConfig(drift) {
    for (const d of drift) {
      const r = await this.#post('/settings', { key: d.key, value: d.default });
      if (!r.ok) return { ok: false, error: `${d.key}: ${r.error}` };
    }
    const connect = await this.#post('/connect');
    return connect.ok ? { ok: true, error: null } : { ok: false, error: `connect: ${connect.error}` };
  }

  async #get(path) {
    const res = await this.#fetchImpl(`${this.#baseUrl}${path}`, {
      redirect: 'error', method: 'GET', headers: { ...this.#headers }, signal: AbortSignal.timeout(this.#timeoutMs),
    });
    if (!res?.ok) throw new Error(`HTTP ${res?.status ?? 'error'} from ${path}`);
    return res.json();
  }

  async #post(path, body, timeoutMs = this.#timeoutMs) {
    try {
      const res = await this.#fetchImpl(`${this.#baseUrl}${path}`, {
        redirect: 'error', method: 'POST',
        headers: body === undefined ? this.#headers : { ...this.#headers, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res?.status === 404) return { ok: false, error: 'endpoint-missing' };
      if (res?.status === 409) {
        const held = await res.json().catch(() => ({}));
        return { ok: false, error: 'busy', busy: true, lease: held?.lease ?? null };
      }
      if (!res?.ok) return { ok: false, error: `HTTP ${res?.status ?? 'error'}` };
      const parsed = await res.json().catch(() => ({}));
      if (parsed?.ok === false) return { ok: false, error: String(parsed.error ?? 'refused'), body: parsed };
      return { ok: true, error: null, body: parsed };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err) };
    }
  }
}

export default PianoBridgeLinkActionsAdapter;
