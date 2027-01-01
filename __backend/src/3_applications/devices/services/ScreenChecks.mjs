/**
 * Looks at the real screens after each deploy: opens a list of pages on each device that asks for it
 * (`screen_checks: fitness` in devices.yml), checks them, keeps the pictures, and tells a phone when one is broken.
 *
 * Every page is a rehearsal: muted, and able to save or send nothing. It goes through DeviceCommandService as any
 * operator does, so a screen that is in use is left alone and asked again five minutes later. Whoever touches the screen
 * halfway gets it back, and the pages that are left wait. It never rolls anything back.
 */
import { newRun, pageAfter, pagesLeft, screenCheckPush, settle, toTell } from '#domains/devices/screenChecks.mjs';

const EVERY_MS = 5 * 60_000;
const BY = 'screen-checks';
const KEEP = 20;

/** The screen cannot be checked now. Says why; the next round asks again. */
class NotNow extends Error {}

export class ScreenChecks {
  #deps; #busy = new Set(); #cancel = null;

  /**
   * @param {object} deps
   * @param {() => object} deps.readDevices the household's devices by id
   * @param {Record<string, object[]>} deps.pages
   * @param {{ run(command: object): Promise<object>, inUse(deviceId: string): Promise<string|null> }} deps.commands DeviceCommandService
   * @param {(what: object) => string} deps.faultsScript the check that runs in the page
   * @param {{ runs(deviceId): object[], save(deviceId, runs): void, savePicture(deviceId, build, page, bytes): void, picture(deviceId, build, page): Buffer|null }} deps.store
   * @param {(push: object) => Promise<{ ok: boolean }>} deps.sendPush
   * @param {() => string|null} deps.build the commit that runs
   * @param {() => number} deps.hour the household's hour of the day
   */
  constructor({ readDevices, pages, commands, faultsScript, store, sendPush, build, hour, scheduler, pause, clock = Date.now, logger = console }) {
    this.#deps = { readDevices, pages, commands, faultsScript, store, sendPush, build, hour, scheduler, pause, clock, logger };
  }

  start() {
    this.#cancel ??= this.#deps.scheduler.every(EVERY_MS, () => this.checkAll());
  }

  stop() { this.#cancel?.(); this.#cancel = null; }

  results(deviceId) { return this.#deps.store.runs(deviceId); }

  picture(deviceId, build, page) {
    return this.results(deviceId).some(run => run.build === build && Object.hasOwn(run.pages, page)) ? this.#deps.store.picture(deviceId, build, page) : null;
  }

  async checkAll() {
    const { readDevices, pages } = this.#deps;
    await Promise.all(Object.entries(readDevices() ?? {}).filter(([, device]) => Object.hasOwn(pages, device?.screen_checks ?? ''))
      .map(([id, device]) => this.check(id, device)));
  }

  async check(deviceId, device) {
    const { build, store, clock, hour, sendPush, logger } = this.#deps;
    const now = build();
    if (!now || this.#busy.has(deviceId)) return;
    this.#busy.add(deviceId);
    try {
      const pages = this.#deps.pages[device.screen_checks], [last, ...older] = store.runs(deviceId);
      const before = last && last.build !== now ? [last.state === 'waiting' ? { ...last, state: 'replaced' } : last, ...older] : older;
      let run = last?.build === now ? last : newRun(now, clock());
      const keep = next => { run = next; store.save(deviceId, [run, ...before].slice(0, KEEP)); };
      if (run.state === 'waiting') {
        let reason = null;
        try { await this.#look(deviceId, pages, () => run, keep); } catch (error) { if (!(error instanceof NotNow)) throw error; reason = error.message; }
        keep(settle(run, pages, reason));
        logger.info?.('screen-checks.round', { deviceId, build: now, state: run.state, reason, failed: pages.filter(({ id }) => run.pages[id]?.state === 'failed').map(({ id }) => id) });
      }
      if (toTell(run, { now: clock(), hour: hour() })) {
        const { ok } = await sendPush(screenCheckPush({ deviceId, name: device.name ?? deviceId }, run, pages));
        if (ok) keep({ ...run, told: run.state });
        logger[ok ? 'info' : 'warn']?.('screen-checks.told', { deviceId, state: run.state, ok });
      }
    } catch (error) {
      logger.error?.('screen-checks.failed', { deviceId, error: error.message });
    } finally {
      this.#busy.delete(deviceId);
    }
  }

  async #look(deviceId, pages, current, keep) {
    const { commands, store, faultsScript, pause, clock } = this.#deps;
    const inUse = await commands.inUse(deviceId);
    if (inUse) throw new NotNow(inUse);
    /** What the screen answered, or null when it tried and could not. */
    const tell = async (action, params = {}) => {
      const answer = await commands.run({ deviceId, action, params, by: BY });
      if (answer.state === 'done') return answer.result ?? {};
      if (answer.state === 'failed') return null;
      throw new NotNow(answer.reason ?? { offline: 'It is not in touch with the station', unsupported: 'Its package cannot show a page for checking' }[answer.state] ?? 'It did not answer');
    };
    const note = (id, page) => keep({ ...current(), pages: { ...current().pages, [id]: page } });
    // The page that was up is from before the deploy.
    if (!current().reloaded) {
      if (!await tell('reload')) throw new NotNow('Its page did not come back after a reload');
      keep({ ...current(), reloaded: true });
    }
    try {
      for (const { id, path, find, has = null, answers } of pagesLeft(current(), pages)) {
        const broken = why => note(id, pageAfter(current().pages[id], { at: clock(), path: path ?? null, faults: [{ kind: 'broken', text: why }] }));
        const found = path ? { value: path } : await tell('eval', { js: find });
        if (!found) { broken('Its address could not be found'); continue; }
        if (!found.value) { note(id, { state: 'none', at: clock() }); continue; }
        const opened = await tell('open', { path: found.value, rehearse: true, ...(answers && { answers }) });
        if (!opened) { broken('The screen could not open it'); continue; }
        if (!opened.liveStopped) throw new NotNow('Its package does not stop live messages yet');
        let seen = null, picture = null;
        for (let look = 0; look < 4; look++) {
          if (look) await pause(2500);
          picture = await tell('screenshot');
          seen = (await tell('eval', { js: faultsScript({ has }) }))?.value;
          // Somebody took the screen back: what was seen is theirs, and is not kept.
          if (!seen?.looking) throw new NotNow('Somebody took the screen');
          if (!seen.faults.length) break;
        }
        if (picture?.data) store.savePicture(deviceId, current().build, id, Buffer.from(picture.data, 'base64'));
        note(id, { ...pageAfter(current().pages[id], { at: clock(), path: found.value, faults: seen.faults }), picture: Boolean(picture?.data) });
      }
    } finally {
      await commands.run({ deviceId, action: 'home', by: BY }).catch(() => {});
    }
  }
}
