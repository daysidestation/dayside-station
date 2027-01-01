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
 * `page`, `touch`, `key`, `notes` and `open` stand in for a person's eyes and hands, for tests. The first of them waits
 * until nobody is using the screen. After that the same operator keeps the controls while less than five minutes pass
 * between two commands, because their own touches now count as use.
 *
 * `eval` runs code in the page, for the same operator: it reads and moves whatever the page holds. `open` with `rehearse`
 * shows a page that is muted and can save nothing, and `home` ends that. `state` reads the state machines a page names,
 * `move` moves one, and `measure` says how smooth the page is.
 *
 * `update` installs a package that was sent to the station before (DevicePackages). The device checks who signed it.
 *
 * `controls` and `do` are for the app that is on, not the machine: what it offers to have done, and one of those.
 */
const IN_USE_MS = 5 * 60_000;

/** `interrupts` breaks into what is on. `script` is one the station runs in the page of any terminal that takes `eval`. `remote` is the same thing as a screen the station calls knows it. */
const part = value => typeof value === 'number' && value >= 0 && value <= 1;
const spot = at => (at && part(at.x) && part(at.y) ? { x: at.x, y: at.y } : null);
const words = (value, most) => (typeof value === 'string' && value.trim() && value.length <= most ? value : null);
const time = (value, most) => (Number.isInteger(value) && value >= 1 && value <= most ? value : undefined);

/** What each needs to be told, or null when that makes no sense. */
const HANDS = {
  page: ({ has }) => (has === undefined ? {} : words(has, 200) ? { has } : null),
  touch({ name, css, at, to, ms }) {
    const [target, more] = [[['name', words(name, 200)], ['css', words(css, 200)], ['at', spot(at)]].filter(([, value]) => value), to === undefined ? null : spot(to)];
    if (target.length !== 1 || (to !== undefined && !more) || (ms !== undefined && !time(ms, 10_000))) return null;
    return { ...Object.fromEntries(target), ...(more && { to: more }), ...(ms && { ms }) };
  },
  key({ key, text }) { return words(key, 20) && !text ? { key } : words(text, 500) && !key ? { text } : null; },
  notes({ notes }) {
    const fits = Array.isArray(notes) && notes.length > 0 && notes.length <= 64 && notes.every(row => Number.isInteger(row?.note) && row.note >= 0 && row.note <= 127);
    return fits ? { notes: notes.map(({ note, at, ms, velocity }) => ({ note, ...(time(at, 30_000) && { at }), ...(time(ms, 30_000) && { ms }), ...(time(velocity, 127) && { velocity }) })) } : null;
  },
  open({ path, test, rehearse, answers }) {
    if (!words(path, 500) || !/^\/(?!\/)/.test(path)) return null;
    if (answers !== undefined && !(rehearse === true && answers && typeof answers === 'object' && !Array.isArray(answers) && Object.keys(answers).every(key => key.startsWith('/api/')))) return null;
    return { path, ...(test === true && { test }), ...(rehearse === true && { rehearse }), ...(answers && { answers }) };
  },
  // 0 ends it.
  hold: ({ seconds }) => (seconds === 0 || time(seconds, 3_600) ? { seconds } : null),
  state: ({ machine }) => (machine === undefined ? {} : words(machine, 60) ? { machine } : null),
  move: ({ machine, move, value }) => (words(machine, 60) && words(move, 60) ? { machine, move, ...(value !== undefined && { value }) } : null),
  measure: ({ seconds = 5 }) => (time(seconds, 20) ? { seconds } : null),
  update: ({ statement, signature, back }) => (back === true ? { back } : words(statement, 2_000) && words(signature, 500) ? { statement, signature } : null),
  eval({ js }) { return words(js, 50_000) ? { js } : null; },
};

export const DEVICE_COMMANDS = Object.freeze({
  reload: { interrupts: true, timeoutMs: 75_000, remote: 'refresh' },
  restart: { interrupts: true, timeoutMs: 75_000, remote: 'restart-app' },
  show: { timeoutMs: 20_000, remote: 'foreground' },
  sound: { timeoutMs: 20_000 },
  screenshot: { timeoutMs: 30_000, remote: 'screenshot' },
  page: { timeoutMs: 20_000, script: true, remote: 'page' },
  touch: { interrupts: true, hands: true, timeoutMs: 30_000, remote: 'touch' },
  key: { interrupts: true, hands: true, timeoutMs: 20_000, remote: 'key' },
  notes: { interrupts: true, hands: true, timeoutMs: 45_000, remote: 'notes' },
  open: { interrupts: true, hands: true, timeoutMs: 75_000, remote: 'open' },
  hold: { interrupts: true, hands: true, timeoutMs: 20_000, remote: 'hold' },
  state: { timeoutMs: 20_000, script: true, remote: 'state' },
  move: { interrupts: true, hands: true, timeoutMs: 30_000, script: true, remote: 'move' },
  measure: { timeoutMs: 45_000, script: true, remote: 'measure' },
  eval: { interrupts: true, hands: true, timeoutMs: 45_000, remote: 'eval' },
  home: { timeoutMs: 45_000 },
  'screen-on': { timeoutMs: 20_000, remote: 'screen-on' },
  'screen-off': { interrupts: true, hands: true, timeoutMs: 20_000, remote: 'screen-off' },
  reboot: { interrupts: true, timeoutMs: 20_000, remote: 'reboot' },
  // Answered when the device has the package and it is right. How it went then is `update` in its report.
  update: { interrupts: true, timeoutMs: 85_000 },
  logs: { timeoutMs: 20_000, params: ({ lines }) => ({ lines: Math.max(1, Math.min(500, Math.trunc(Number(lines)) || 100)) }) },
});

export class DeviceCommandService {
  #reports;
  #remote;
  #terminals;
  #isRemote;
  #nowPlaying;
  #lastUse;
  #app;
  #equipment;
  #clock;
  #logger;
  /** Who has the controls of a device, and since which command: deviceId → { by, at }. */
  #hands = new Map();

  /**
   * @param {object} deps
   * @param {object} deps.reports DeviceReportService
   * @param {{ performAction(id, action, params, by), getScreenshot(id), readPage(id, what), useHands(id, what, params) }} [deps.remote]
   * @param {{ run(deviceId, action, params, options) }} [deps.terminals] the same for a terminal that reports in, answering a `state`
   * @param {(deviceId: string) => boolean} [deps.isRemote]
   * @param {(deviceId: string) => { state: string, title: string|null }|null} [deps.nowPlaying] what is on that
   *   somebody would lose: `showing` is a document, a game or a picture that is open. Null for an app merely running
   * @param {(deviceId: string, sinceMs: number) => Promise<string|null>} deps.lastUse what somebody last did on it in
   *   that time, in words, or null. Throws when that cannot be read.
   * @param {{ controls(deviceId): { activityId: string, on: string|null, controls: object[] }|null,
   *   run(deviceId, { activityId, action, by, saves? }): Promise<{ ok: boolean, error?: string, code?: string }> }} [deps.app]
   * @param {(deviceId: string) => object|null} [deps.equipment] what is attached to a station (HardwareNames), or null
   */
  constructor({ reports, remote = null, terminals = null, isRemote = () => false, nowPlaying = () => null, lastUse, app = null, equipment = () => null, clock = Date, logger = null }) {
    this.#reports = reports;
    this.#remote = remote;
    this.#terminals = terminals;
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
    if (reported) return Object.keys(DEVICE_COMMANDS).filter(name => reported.includes(name) || (DEVICE_COMMANDS[name].script && reported.includes('eval')));
    return this.#isRemote(deviceId) ? Object.keys(DEVICE_COMMANDS).filter(name => DEVICE_COMMANDS[name].remote) : [];
  }

  /** Why the screen counts as in use, in words, or null when nobody is using it. */
  async inUse(deviceId) {
    const use = this.#reports.latest(deviceId)?.report.use;
    const now = this.#clock.now();
    if (use?.lastInputAt && now - Date.parse(use.lastInputAt) < IN_USE_MS) return 'Somebody touched it in the last five minutes';
    if (use?.sounding && !await this.#onlyBackgroundMusic(deviceId)) return 'It is making sound';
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

  /** A menu that plays music to an empty room says so in `background-music`. Anything else that sounds is somebody's. */
  async #onlyBackgroundMusic(deviceId) {
    if (!this.#terminals || !this.commands(deviceId).includes('state')) return false;
    const answer = await this.#terminals.run(deviceId, 'state', { machine: 'background-music' }, { timeoutMs: 8_000 }).catch(() => null);
    return answer?.state === 'done' && answer.result?.state?.playing === true;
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
    const given = Object.hasOwn(HANDS, action) ? HANDS[action](params ?? {}) : {};
    if (!given) return { state: 'failed', error: `That is not something to ${action}` };
    const held = this.#hands.get(deviceId);
    const mine = command.hands && held?.by === by && this.#clock.now() - held.at < IN_USE_MS;
    if (command.interrupts && !interrupt && !mine) {
      const reason = await this.inUse(deviceId);
      if (reason) {
        this.#logger?.info?.('device.command.refused', { deviceId, action, by, reason });
        return { state: 'in_use', reason };
      }
    }
    if (command.hands) this.#hands.set(deviceId, { by, at: this.#clock.now() });
    const startedAt = this.#clock.now();
    const answer = !latest ? await this.#onRemote(deviceId, command.remote, by, given)
      : this.#terminals && Object.hasOwn(HANDS, action) ? await this.#terminals.run(deviceId, action, given, { timeoutMs: command.timeoutMs })
      : await this.#reports.send(deviceId, action, command.params?.(params ?? {}) ?? {}, { timeoutMs: command.timeoutMs });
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

  async #onRemote(deviceId, action, by, given) {
    try {
      if (action === 'screenshot') {
        const { buffer, contentType } = await this.#remote.getScreenshot(deviceId);
        return { state: 'done', result: { type: contentType || 'image/png', data: Buffer.from(buffer).toString('base64') } };
      }
      if (given.rehearse) return { state: 'failed', error: 'This device cannot rehearse a page yet' };
      if (action === 'page') return { state: 'done', result: await this.#remote.readPage(deviceId, given) };
      if (Object.hasOwn(HANDS, action)) return { state: 'done', result: await this.#remote.useHands(deviceId, action, given) };
      return { state: 'done', result: (await this.#remote.performAction(deviceId, action, {}, by)).result ?? null };
    } catch (error) {
      return { state: 'failed', error: error.message };
    }
  }
}
