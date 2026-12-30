/**
 * Commands a person gives a screen from here, whatever kind of screen it is: a terminal that reports in
 * (DeviceReportService) or one the station calls itself (`remote`).
 *
 * What would interrupt somebody is refused while the screen is in use, naming what is on, until the person says to go
 * ahead. Not being able to tell counts as in use.
 *
 * Every answer has a `state`:
 *   'done'       the device did it, with its `result`
 *   'failed'     the device tried and says why
 *   'no_answer'  it was sent, or never fetched, and nothing came back. It is not sent again
 *   'in_use'     refused; `reason` says what is on
 *   'offline'    the device is not in touch now
 *   'unsupported' this device does not take that command
 *
 * `equipment` is what is attached to a station, by the household's names, from its last report. Nothing is sent.
 *
 * `controls` and `do` are for the app that is on, not the machine: what it offers to have done, and one of those.
 */
const IN_USE_MS = 5 * 60_000;

/** `interrupts` breaks into what is on. `remote` is the same thing as a screen the station calls knows it. */
export const DEVICE_COMMANDS = Object.freeze({
  reload: { interrupts: true, timeoutMs: 75_000, remote: 'refresh' },
  restart: { interrupts: true, timeoutMs: 75_000, remote: 'restart-app' },
  show: { timeoutMs: 20_000, remote: 'foreground' },
  sound: { timeoutMs: 20_000 },
  screenshot: { timeoutMs: 30_000, remote: 'screenshot' },
  logs: { timeoutMs: 20_000, params: ({ lines }) => ({ lines: Math.max(1, Math.min(500, Math.trunc(Number(lines)) || 100)) }) },
});

export class DeviceCommandService {
  #reports;
  #remote;
  #isRemote;
  #nowPlaying;
  #lastUse;
  #app;
  #equipment;
  #clock;
  #logger;

  /**
   * @param {object} deps
   * @param {object} deps.reports DeviceReportService
   * @param {{ performAction(id, action, params, by), getScreenshot(id) }} [deps.remote]
   * @param {(deviceId: string) => boolean} [deps.isRemote]
   * @param {(deviceId: string) => { state: string, title: string|null }|null} [deps.nowPlaying] what is on that
   *   somebody would lose: `showing` is a document, a game or a picture that is open. Null for an app merely running
   * @param {(deviceId: string, sinceMs: number) => Promise<string|null>} deps.lastUse what somebody last did on it in
   *   that time, in words, or null. Throws when that cannot be read.
   * @param {{ controls(deviceId): { activityId: string, on: string|null, controls: object[] }|null,
   *   run(deviceId, { activityId, action, by, saves? }): Promise<{ ok: boolean, error?: string, code?: string }> }} [deps.app]
   * @param {(deviceId: string) => object|null} [deps.equipment] what is attached to a station (HardwareNames), or null
   */
  constructor({ reports, remote = null, isRemote = () => false, nowPlaying = () => null, lastUse, app = null, equipment = () => null, clock = Date, logger = null }) {
    this.#reports = reports;
    this.#remote = remote;
    this.#isRemote = isRemote;
    this.#nowPlaying = nowPlaying;
    this.#lastUse = lastUse;
    this.#app = app;
    this.#equipment = equipment;
    this.#clock = clock;
    this.#logger = logger;
  }

  /** What this device can be told to do. */
  commands(deviceId) {
    const reported = this.#reports.latest(deviceId)?.report.commands;
    if (reported) return Object.keys(DEVICE_COMMANDS).filter(name => reported.includes(name));
    return this.#isRemote(deviceId) ? Object.keys(DEVICE_COMMANDS).filter(name => DEVICE_COMMANDS[name].remote) : [];
  }

  /** Why the screen counts as in use, in words, or null when nobody is using it. */
  async inUse(deviceId) {
    const use = this.#reports.latest(deviceId)?.report.use;
    if (use?.sounding) return 'It is making sound';
    const now = this.#clock.now();
    if (use?.lastInputAt && now - Date.parse(use.lastInputAt) < IN_USE_MS) return 'Somebody touched it in the last five minutes';
    const playing = this.#nowPlaying(deviceId);
    if (playing?.state === 'playing') return `It is playing ${playing.title ?? 'something'}`;
    if (playing?.state === 'showing') return `${playing.title ?? 'Something'} is open on it`;
    try {
      const done = await this.#lastUse(deviceId, IN_USE_MS);
      return done ? `In the last five minutes: ${done}` : null;
    } catch (error) {
      this.#logger?.warn?.('device.command.use-unknown', { deviceId, error: error.message });
      return 'The station cannot tell whether anyone is using it';
    }
  }

  async run({ deviceId, action, params = {}, interrupt = false, by = null }) {
    if (this.#app && ['controls', 'do'].includes(action)) {
      const { activityId = null, on = null, controls = [] } = this.#app.controls(deviceId) ?? {};
      return action === 'controls' ? { state: 'done', result: { on, controls } }
        : this.#doInApp({ deviceId, activityId, control: controls.find(({ id }) => id === params?.control), confirmed: params?.confirmed === true, by });
    }
    if (action === 'equipment') {
      const result = this.#equipment(deviceId);
      return result ? { state: 'done', result } : { state: 'unsupported', commands: this.commands(deviceId) };
    }
    const command = Object.hasOwn(DEVICE_COMMANDS, action) ? DEVICE_COMMANDS[action] : null;
    if (!command || !this.commands(deviceId).includes(action)) return { state: 'unsupported', commands: this.commands(deviceId) };
    const latest = this.#reports.latest(deviceId);
    if (latest && !latest.online) return { state: 'offline', lastSeenAt: new Date(latest.at).toISOString() };
    if (command.interrupts && !interrupt) {
      const reason = await this.inUse(deviceId);
      if (reason) {
        this.#logger?.info?.('device.command.refused', { deviceId, action, by, reason });
        return { state: 'in_use', reason };
      }
    }
    const startedAt = this.#clock.now();
    const answer = latest
      ? await this.#reports.send(deviceId, action, command.params?.(params ?? {}) ?? {}, { timeoutMs: command.timeoutMs })
      : await this.#onRemote(deviceId, command.remote, by);
    this.#logger?.[answer.state === 'done' ? 'info' : 'warn']?.('device.command.answered', { deviceId, action, by, interrupt,
      state: answer.state, error: answer.error ?? null, tookMs: this.#clock.now() - startedAt });
    return answer;
  }

  async #doInApp({ deviceId, activityId, control, confirmed, by }) {
    if (!control || control.available === false) return { state: 'failed', error: 'What is on does not offer that now' };
    if (control.confirm && !confirmed) return { state: 'failed', error: `"${control.label}" has to be confirmed${control.warning ? `. ${control.warning}` : ''}` };
    const answer = await this.#app.run(deviceId, { activityId, action: control.id, by, ...(control.saves && { saves: true }) });
    this.#logger?.[answer?.ok ? 'info' : 'warn']?.('device.command.app', { deviceId, control: control.id, by, ok: answer?.ok === true, code: answer?.code ?? null });
    return answer?.ok ? { state: 'done', result: { done: control.id, ...(answer.note && { note: answer.note }) } } : { state: 'failed', error: answer?.error ?? 'The screen did not do it' };
  }

  async #onRemote(deviceId, action, by) {
    try {
      if (action === 'screenshot') {
        const { buffer, contentType } = await this.#remote.getScreenshot(deviceId);
        return { state: 'done', result: { type: contentType || 'image/png', data: Buffer.from(buffer).toString('base64') } };
      }
      return { state: 'done', result: (await this.#remote.performAction(deviceId, action, {}, by)).result ?? null };
    } catch (error) {
      return { state: 'failed', error: error.message };
    }
  }
}
