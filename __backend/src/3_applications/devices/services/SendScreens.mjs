/**
 * Which screen of a device a send means, and turning to it. The household says it in the device's `play_on`
 * (0_system/config/deviceScreens.mjs); a send may name a screen for itself. Without either nothing is chosen here, and
 * the load goes to the main screen.
 *
 * @module applications/devices/services
 */
import { replacesWhatPlays } from './wakeAndLoadQuery.mjs';

/** A send that does not say who made it counts as this one, never as a person's. */
const UNSAID = 'home-automation';
const AUTOMATIC = ['scheduled', UNSAID, 'scan', 'ambience'];
const PERSON = 'person';
const CURRENT = 'current';

const LOOK_MS = 500;
/** For a device that does not say how long its displays may take. */
const POWER_ON_MS = 98_000;
/** A display that says it is on is given this long to be seen by its machine, however long the switching took. */
const PICTURE_MS = 15_000;
/** A display that went off gives up its place after four seconds; the station looks every three. */
const GIVE_UP_MS = 12_000;

const named = ({ id, name }) => ({ id, name });

export class SendScreens {
  #screens; #pairs; #deviceOf; #clock; #scheduler; #logger;

  /**
   * @param {object} deps
   * @param {import('./DeviceScreens.mjs').DeviceScreens} deps.screens
   * @param {{ screens: (deviceId: string) => object[], heldBy: (deviceId: string) => string|null }} deps.pairs
   * @param {(deviceId: string) => object|null} deps.deviceOf
   */
  constructor({ screens, pairs, deviceOf, clock, scheduler, logger = null }) {
    this.#screens = screens;
    this.#pairs = pairs;
    this.#deviceOf = deviceOf;
    this.#clock = clock;
    this.#scheduler = scheduler;
    this.#logger = logger;
  }

  #find(deviceId) { return this.#screens.list().find(device => device.deviceId === deviceId) ?? null; }

  /** A send that names a screen the device does not have. @returns {{ code: string, error: string }|null} */
  refusalOf(deviceId, { screen } = {}) {
    if (screen === undefined || screen === null) return null;
    return this.#find(deviceId)?.screens.some(({ id }) => id === screen) && this.#pairs.screens(deviceId).length ? null
      : { code: 'SCREEN_UNKNOWN', error: 'This device has no such screen' };
  }

  /**
   * The screen a send means, or null for whichever is the main one. Only a send that replaces what plays means one:
   * what is added goes where the queue is.
   */
  chosen(deviceId, query, options) {
    const device = this.#find(deviceId);
    // Without a pair the station does not change the main screen.
    if (!device || !replacesWhatPlays(query, options) || !this.#pairs.screens(deviceId).length) return null;
    const kind = options.sendKind === PERSON || AUTOMATIC.includes(options.sendKind) ? options.sendKind : UNSAID;
    const id = options.screen ?? (kind === PERSON ? null : device.playOn?.automatic[kind]) ?? device.playOn?.screen ?? CURRENT;
    const screen = id === CURRENT ? null : device.screens.find(one => one.id === id);
    if (!screen) return null;
    return { deviceId, kind, automatic: kind !== PERSON, screen, address: this.#screens.addressOf(screen.page),
      others: device.screens.filter(one => one !== screen) };
  }

  #mainOf({ screen, others }) {
    const main = this.#screens.mainOf(this.#screens.deviceOf(screen.page));
    return [screen, ...others].find(({ page }) => this.#screens.addressOf(page) === main);
  }

  #powerOf({ deviceId }, { id }) { return this.#pairs.screens(deviceId).find(screen => screen.id === id)?.power ?? 'unknown'; }

  #isReady(chosen) {
    return this.#mainOf(chosen) === chosen.screen && !this.#screens.settled(chosen.deviceId)
      && (!chosen.screen.display || this.#powerOf(chosen, chosen.screen) === 'on');
  }

  /** Asked of the house itself: what the station last saw can be seconds old. */
  async #isLit({ deviceId, screen }) {
    try { return (await this.#deviceOf(deviceId)?.getState())?.power?.displays?.[screen.display] === 'on'; } catch { return false; }
  }

  /** Whether a send to another screen of the device would play there now: what a page may offer instead. */
  #isFree(chosen, one) {
    const main = this.#mainOf(chosen);
    if (this.#pairs.heldBy(chosen.deviceId)) return false;
    if (one.display) return this.#powerOf(chosen, one) === 'on';
    return !this.#litBeside(chosen, one) && (main === one || this.#powerOf(chosen, main) === 'off');
  }

  /** Another screen's display that is on, or undefined. */
  #litBeside(chosen, screen) {
    return [chosen.screen, ...chosen.others].find(one => one !== screen && one.display && this.#powerOf(chosen, one) === 'on');
  }

  #refusal(chosen, { shows = () => true }, code, error) {
    const others = chosen.others.filter(one => this.#isFree(chosen, one) && shows(this.#screens.addressOf(one.page)));
    return { code, error, screen: named(chosen.screen), otherScreens: others.map(named) };
  }

  /** The refusal when something is open on the main screen that a send would end, or null. */
  #held(chosen, send) {
    const schema = this.#pairs.heldBy(chosen.deviceId);
    if (!schema) return null;
    const main = this.#mainOf(chosen);
    return this.#refusal(chosen, send, 'SCREEN_HELD', schema === 'game.session' ? `A game is open on ${main.name}. Try again when it is over.`
      : `${main.name} is in use, and what is open there would be lost. Try again when it is over.`);
  }

  /**
   * Makes the chosen screen the main one, with what plays on the other one ending there. An automatic send whose screen
   * cannot be used goes to the main one (`fellBack`).
   * @param {object} send
   * @param {() => boolean} send.isStopped  whether the send was called off
   * @param {() => Promise<boolean>} [send.mayWrite]
   * @param {number} [send.since]  for a second try: when the first was made
   * @param {number} send.startTime
   * @param {(address: string) => boolean} [send.shows]  whether the screen at an address takes what is sent
   * @returns {Promise<{ screen: object, power: object|null, fellBack?: true } | { stopped: true, power?: object }
   *   | { refusal: object, power?: object } | { notOn: object, power: object }>}
   *   `power`: what switching it on came to; null for a screen nobody has to switch on
   */
  async turnTo(chosen, send) {
    const { screen } = chosen;
    if (!screen.display) return this.#turnToSmall(chosen, send);
    const since = send.since ?? (chosen.automatic ? send.startTime : undefined);
    if (this.#isReady(chosen) && await this.#isLit(chosen)) {
      if (since === undefined) this.#deviceOf(chosen.deviceId).keepOn(screen.display);
      return { screen, power: { ok: true, verified: true, skipped: 'already_on' } };
    }
    const held = this.#mainOf(chosen) === screen ? null : this.#held(chosen, send);
    if (held) return { refusal: held };
    const release = this.#screens.claim(chosen.address);
    try { return await this.#switchOn(chosen, send, since); } finally { release(); }
  }

  async #switchOn(chosen, send, since) {
    const { deviceId, screen } = chosen;
    const { isStopped, mayWrite = async () => true } = send;
    const device = this.#deviceOf(deviceId);
    const began = this.#clock.now();
    if (!await mayWrite() || isStopped()) return { stopped: true };
    this.#logger?.info?.('wake-and-load.screen.switching-on', { deviceId, screen: screen.id, kind: chosen.kind });
    const power = await Promise.resolve(device.powerOn(screen.display, { since })).catch(error => ({ ok: false, error: error.message }));
    const until = power.ok ? Math.max(began + (device.powerOnWaitMs ?? POWER_ON_MS), this.#clock.now() + PICTURE_MS) : 0;
    for (;;) {
      if (isStopped()) return { stopped: true, power };
      if (this.#isReady(chosen)) return { screen, power: { ...power, ok: true, verified: true } };
      const held = this.#mainOf(chosen) === screen ? null : this.#held(chosen, send);
      if (held) return { refusal: held, power };
      if (this.#clock.now() >= until) break;
      await this.#scheduler.wait(LOOK_MS);
    }
    const reason = power.ok ? 'No picture' : power.error ?? 'Not switched on';
    const instead = chosen.automatic ? await this.fallBack(chosen, send, reason) : null;
    if (instead) return instead.fellBack ? instead : { ...instead, power };
    this.#logger?.warn?.('wake-and-load.screen.not-on', { deviceId, screen: screen.id, kind: chosen.kind, reason });
    return { notOn: this.#refusal(chosen, send, 'SCREEN_NOT_ON', `${screen.name} did not turn on`), power: { ...power, error: reason } };
  }

  /**
   * The main screen for an automatic send, once that is not known to be off: one that went off gives up its place first.
   * Nothing is switched on. Null when no screen takes over.
   */
  async fallBack(chosen, send, reason) {
    const until = this.#clock.now() + GIVE_UP_MS;
    for (;;) {
      if (send.isStopped()) return { stopped: true };
      const held = this.#held(chosen, send);
      if (held) return { refusal: held };
      const main = this.#mainOf(chosen);
      if (!this.#screens.settled(chosen.deviceId) && !(main.display && this.#powerOf(chosen, main) === 'off')) {
        this.#logger?.warn?.('wake-and-load.screen.fell-back', { deviceId: chosen.deviceId, screen: chosen.screen.id, to: main.id, kind: chosen.kind, reason });
        return { screen: main, power: main.display ? { ok: true, verified: true, skipped: 'main_screen' } : null, fellBack: true };
      }
      if (this.#clock.now() >= until) return null;
      await this.#scheduler.wait(LOOK_MS);
    }
  }

  /** A display that is on is always the main screen, so a screen beside it can only play once that one is off. */
  async #turnToSmall(chosen, send) {
    const { screen } = chosen;
    const until = this.#clock.now() + GIVE_UP_MS;
    for (;;) {
      if (send.isStopped()) return { stopped: true };
      const main = this.#mainOf(chosen);
      const lit = this.#litBeside(chosen, screen);
      const inTheWay = lit ?? (main !== screen && this.#powerOf(chosen, main) === 'unknown' ? main : null);
      if (inTheWay) {
        const reason = lit ? `${lit.name} is on` : `It is not known whether ${inTheWay.name} is off`;
        return (chosen.automatic ? await this.fallBack(chosen, send, reason) : null)
          ?? { refusal: this.#refusal(chosen, send, 'OTHER_SCREEN_ON', `${reason}, so everything plays there. Turn ${inTheWay.name} off to use ${screen.name}.`) };
      }
      if (this.#isReady(chosen)) return { screen, power: null };
      if (main !== screen && this.#clock.now() >= until) {
        const error = `${screen.name} did not take over from ${main.name}`;
        this.#logger?.warn?.('wake-and-load.screen.not-on', { deviceId: chosen.deviceId, screen: screen.id, kind: chosen.kind, reason: error });
        return { notOn: this.#refusal(chosen, send, 'SCREEN_NOT_ON', error), power: { ok: false, error } };
      }
      await this.#scheduler.wait(LOOK_MS);
    }
  }
}

export default SendScreens;
