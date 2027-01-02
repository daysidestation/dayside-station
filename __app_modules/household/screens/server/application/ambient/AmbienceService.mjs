import { selectAmbience } from '../../domain/ambient/selectAmbience.mjs';

const TIERS = ['art', 'active', 'showtime'];
const NFC_TIERS = new Map([['silent', 'art'], ['ambient', 'active'], ['active', 'showtime']]);
const SOURCES = ['api', 'remote', 'remote-switch', 'schedule', 'step-back'];
const FRESH_MS = 15000;

/** Prove the current queue visit is an exact resolved recording or reviewed clip. */
export function matchesVideoVisit(snapshot, playables) {
  if (snapshot?.state !== 'playing' || !Array.isArray(playables)) return false;
  const queue = snapshot.queue;
  const entry = Number.isInteger(queue?.currentIndex) ? queue.items?.[queue.currentIndex] : null;
  if (!entry?.queueItemId || (Array.isArray(queue.executionOrder) && queue.executionOrder[0] !== entry.queueItemId)) return false;
  return playables.some(item => {
    const base = item.contentId ?? item.id;
    if (![item.id, base].includes(snapshot.currentItem?.contentId) || ![item.id, base].includes(entry.contentId)) return false;
    if (item.segment && [entry.id, entry.contentId, snapshot.currentItem?.contentId].some(id => typeof id === 'string' && id.includes('#') && id !== item.id)) return false;
    if (!item.segment) return entry.segment == null && (entry.id === item.id || entry.contentId === item.id);
    if (entry.segment?.start !== item.segment.start || entry.segment?.end !== item.segment.end) return false;
    return Number.isFinite(snapshot.position) && snapshot.position >= item.segment.start && snapshot.position < item.segment.end;
  });
}

/** Selects only reviewed material and admits a start against live screen state. */
export class AmbienceService {
  #ports; #inflight = new Map();
  constructor(ports) {
    // Waiting for a screen goes through the clock port: this layer holds no
    // timers. Composition (ambient-runtime) gives a plain clock a wait.
    if (typeof ports?.clock?.wait !== 'function') {
      throw new TypeError('AmbienceService needs a clock port with wait(ms); build it through createAmbienceRuntime');
    }
    this.#ports = ports;
  }
  #now() { return this.#ports.clock?.now?.() ?? Date.now(); }
  async #playables(ref) {
    const catalog = this.#ports.contentCatalog;
    const resolution = await catalog.resolve(ref);
    return resolution ? await catalog.resolvePlayables(resolution, ref, { opened: true }) : [];
  }
  async #choice(choice, occasion, row, fixed = false) {
    const { artService, ambianceService, savedQueryService } = this.#ports;
    if (choice.tier === 'showtime') {
      const query = await savedQueryService.getQuery(choice.ref.slice(6));
      const item = query?.items?.length === 1 ? query.items[0] : null;
      if (item?.source !== 'reviewed-rotation' || item.params?.profile !== occasion) return null;
      const playables = await this.#playables(choice.ref);
      return Array.isArray(playables) && playables.length ? { ...choice, playables } : null;
    }
    const result = await artService.getPreset(choice.ref.slice(4));
    const preset = result?.kind === 'found' ? result.value : null;
    if (!preset) return null;
    if (fixed && (preset.matching || !preset.collection || !await artService.isFixedCollection(preset.collection))) return null;
    if (choice.tier === 'art') {
      // An explicitly configured art collection is the artwork approval unit
      // for collection-backed modes. Art and Active can share that exact pool.
      if (typeof preset.collection === 'string' && preset.collection && !preset.music && !preset.matching) return { ...choice };
      if (preset.reviewProfile !== occasion || preset.advance !== 'timer' || preset.music || preset.matching) return null;
      return await ambianceService.canPresent({ profile: occasion, trackIds: null }) ? { ...choice } : null;
    }
    if (!preset.music?.queue) return null;
    const playables = await this.#playables(preset.music.queue);
    if (!Array.isArray(playables) || !playables.length) return null;

    // Collection-backed Active uses the same curated artwork pool as its Art
    // tier and adds its configured music queue. Profile-matched Active remains
    // available for catalogs that pair individual tracks with artwork.
    if (!preset.matching && typeof preset.collection === 'string' && preset.collection) {
      const artChoice = typeof row?.art === 'string' && row.art.startsWith('art:')
        ? await artService.getPreset(row.art.slice(4)) : null;
      const artPreset = artChoice?.kind === 'found' ? artChoice.value : null;
      if (artPreset?.collection !== preset.collection || artPreset.music || artPreset.matching) return null;
      return { ...choice, playables };
    }
    if (preset.matching?.profile !== occasion) return null;
    const trackIds = playables.map(item => item?.id).filter(Boolean);
    return trackIds.length && await ambianceService.canPresent({ profile: occasion, trackIds }) ? { ...choice } : null;
  }
  async #select(selector, tier, at) {
    const selection = selectAmbience(selector, at, tier);
    for (const choice of selection.choices) {
      try {
        const viable = await this.#choice(choice, selection.occasion, selector.programs?.[selection.occasion]);
        if (viable) return { ...selection, ...viable, choices: undefined };
      } catch (error) {
        this.#ports.logger?.warn?.('ambience.preflight.unavailable', { tier: choice.tier, ref: choice.ref, error: error.message });
      }
    }
    return null;
  }
  async preview(tier = 'art', at = new Date(this.#now())) {
    const selector = await this.#ports.catalog.load();
    if (!selector) return null;
    const selected = await this.#select(selector, tier, at);
    return selected ? { occasion: selected.occasion, requested: selected.requested, tier: selected.tier, ref: selected.ref } : null;
  }
  async #fixedChoice(selector, tier, id) {
    if (typeof id !== 'string' || !Object.hasOwn(selector.themes ?? {}, id)) return null;
    const theme = selector.themes[id];
    if (!theme[tier]) return null;
    try {
      const choice = await this.#choice({ tier, ref: theme[tier] }, theme.reviewProfile, theme, true);
      return choice && { ...choice, occasion: id };
    } catch (error) {
      this.#ports.logger?.warn?.('ambience.theme.unavailable', { id, tier, error: error.message });
      return null;
    }
  }
  async nfcOptions() {
    const selector = await this.#ports.catalog.load();
    if (!selector) return [];
    const levels = [];
    for (const [id, tier] of NFC_TIERS) {
      const themes = [];
      for (const [key, theme] of Object.entries(selector.themes ?? {})) {
        if (await this.#fixedChoice(selector, tier, key)) themes.push({ id: key, label: theme.label });
      }
      const automatic = Object.values(selector.programs).some(row => row[tier]);
      if (automatic || themes.length) levels.push({ id, themes, ...(!automatic && { automatic: false }) });
    }
    return levels.length ? [{ id: selector.device, label: selector.label || selector.device, levels }] : [];
  }
  async startNfc({ target, level, theme }) {
    if (!NFC_TIERS.has(level)) return { status: 'skipped', reason: 'invalid-request' };
    return this.#guardedStart({ deviceId: target, tier: NFC_TIERS.get(level) }, theme, true);
  }
  start(request) {
    return this.#guardedStart(request);
  }
  #guardedStart(request, theme, nfc = false) {
    const { deviceId, tier = 'art', source = 'api' } = request;
    const pending = this.#inflight.get(deviceId);
    if (pending) {
      if (pending.tier === tier && pending.source === source && pending.theme === theme && pending.nfc === nfc) return pending.promise;
      return Promise.resolve({ status: 'skipped', reason: 'start-in-progress' });
    }
    const promise = this.#start(request, theme, nfc).finally(() => this.#inflight.delete(deviceId));
    this.#inflight.set(deviceId, { tier, source, theme, nfc, promise });
    return promise;
  }
  #snapshot(id) {
    const record = this.#ports.sessions.getSnapshot(id);
    const timestamp = Date.parse(record?.lastSeenAt);
    if (record?.online !== true || !Number.isFinite(timestamp) || this.#now() - timestamp > FRESH_MS || timestamp > this.#now()) return null;
    return record.snapshot ?? null;
  }
  #mediaVisit(id) {
    const snapshot = this.#snapshot(id);
    const queue = snapshot?.queue;
    const entry = Number.isInteger(queue?.currentIndex) ? queue.items?.[queue.currentIndex] : null;
    const owner = snapshot?.meta?.playbackOwner?.ownerInstanceId;
    if (!owner || !entry?.queueItemId || !entry.contentId || snapshot?.currentItem?.contentId !== entry.contentId) return null;
    return JSON.stringify([owner, entry.queueItemId, entry.contentId]);
  }
  #occupied(id) {
    const current = this.#ports.tracker.current(id);
    const scene = current?.scene;
    if (scene ? !(scene.kind === 'home' || (scene.kind === 'art' && !scene.ref)) : current?.active || current?.playing) return true;
    const snapshot = this.#snapshot(id);
    return !!snapshot && ['playing', 'paused', 'loading', 'buffering'].includes(snapshot.state);
  }
  async #admit(id, source, selector) {
    const fleet = await this.#ports.fleet.state(id);
    const power = fleet?.state?.power?.displays?.tv;
    if (power !== (source === 'step-back' || source === 'remote-switch' ? 'on' : 'off')) return false;
    if (await this.#ports.hasActiveCall(id)) return false;
    if (source === 'schedule' && (!selector.schedule?.vacation_entity || typeof this.#ports.vacationOff !== 'function'
      || await this.#ports.vacationOff(selector.schedule.vacation_entity) !== true)) return false;
    if (source === 'remote-switch') {
      const scene = this.#ports.tracker.current(id)?.scene;
      return !!scene?.ready && ['home', 'art', 'active', 'media'].includes(scene.kind);
    }
    if (source === 'step-back') {
      const scene = this.#ports.tracker.current(id)?.scene;
      return !!scene?.ready && ['media', 'active'].includes(scene.kind);
    }
    return !this.#occupied(id);
  }
  async #waitFor(test) {
    const end = this.#now() + FRESH_MS;
    do {
      if (await test()) return true;
      // The clock port waits (composition supplies it): no global timers here.
      await this.#ports.clock.wait(250);
    } while (this.#now() < end);
    return false;
  }
  async #start({ deviceId, tier = 'art', source = 'api' }, theme, nfc) {
    let selected;
    let outcome;
    const finish = (status, reason) => {
      outcome = { status, ...(reason && { reason }), ...(selected && { occasion: selected.occasion, tier: selected.tier, ref: selected.ref }) };
      this.#ports.logger?.info?.('ambience.start', { deviceId, requested: tier, ...outcome });
      return outcome;
    };
    try {
      if (!TIERS.includes(tier) || !SOURCES.includes(source)) return finish('skipped', 'invalid-request');
      // Capture the triggering owner before any asynchronous configuration or
      // admission read; otherwise a replacement during those reads becomes the
      // apparent original and could receive Home.
      const ownerGeneration = this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0;
      const switching = source === 'remote-switch';
      const admittedOwner = switching || source === 'step-back' ? this.#ports.tracker.current(deviceId)?.scene : null;
      const admittedVisit = admittedOwner?.kind === 'media' ? this.#mediaVisit(deviceId) : null;
      if (switching && !admittedOwner?.ready) return finish('skipped', 'unavailable-owner');
      if (source === 'step-back' && (!admittedOwner?.ready || !['media','active'].includes(admittedOwner.kind))) return finish('skipped', 'unavailable-owner');
      if (admittedOwner?.kind === 'media' && !admittedVisit) return finish('skipped', 'unavailable-owner');
      if (admittedOwner?.kind === 'active' && !admittedOwner.visitId) return finish('skipped', 'unavailable-owner');
      const selector = await this.#ports.catalog.load();
      if (!selector || selector.device !== deviceId) return finish('skipped', 'unconfigured');
      if (!await this.#admit(deviceId, source, selector)) return finish('skipped', 'occupied-or-unavailable');
      if (nfc && theme === undefined && !Object.values(selector.programs).some(row => row[tier])) return finish('skipped', 'unavailable');
      selected = theme !== undefined ? await this.#fixedChoice(selector, tier, theme) : await this.#select(selector, source === 'step-back' ? 'art' : tier, new Date(this.#now()));
      if (!selected) return finish('skipped', 'unavailable');
      if (source === 'schedule' && !selected.occasion.startsWith('christmas-') && selected.occasion !== 'july-4th') return finish('skipped', 'out-of-season');
      if ((this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0) !== ownerGeneration || !await this.#admit(deviceId, source, selector)) return finish('skipped', 'occupied-or-unavailable');
      const id = this.#ports.newId();
      const deliveredAt = this.#now();
      if (source === 'step-back') {
        const owner = this.#ports.tracker.current(deviceId)?.scene;
        if ((this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0) !== ownerGeneration || !owner?.ready
          || owner.kind !== admittedOwner?.kind || owner.ref !== admittedOwner?.ref || owner.visitId !== admittedOwner?.visitId
          || (owner.kind === 'media' && this.#mediaVisit(deviceId) !== admittedVisit)) return finish('skipped', 'new-owner');
        const home = await this.#ports.sessions.input(deviceId, { action: 'home', commandId: id });
        if (!home?.ok) return finish('failed', 'home-failed');
        let root = false;
        const end = this.#now() + FRESH_MS;
        do {
          if ((this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0) !== ownerGeneration) return finish('skipped', 'new-owner');
          const current = this.#ports.tracker.current(deviceId);
          if (current?.lastSeen > deliveredAt && current.scene?.kind === 'home') { root = true; break; }
          const scene = current?.scene;
          if (!scene || scene.kind !== owner.kind || scene.ref !== owner.ref || scene.visitId !== owner.visitId) return finish('skipped', 'new-owner');
          await this.#ports.clock.wait(250);
        } while (this.#now() < end);
        if (!root) return finish('failed', 'home-timeout');
        if (await this.#ports.hasActiveCall(deviceId)) return finish('skipped', 'new-owner');
        if ((this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0) !== ownerGeneration || this.#ports.tracker.current(deviceId)?.scene?.kind !== 'home') return finish('skipped', 'new-owner');
        const sent = await this.#ports.sendDisplay(deviceId, selected.ref, this.#ports.newId());
        if (!sent?.ok) return finish('failed', 'delivery-failed');
      } else {
        const baseline = this.#ports.tracker.current(deviceId)?.scene;
        const guardAmbience = () => {
          const scene = this.#ports.tracker.current(deviceId)?.scene;
          if (switching) {
            return (this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0) === ownerGeneration
              && scene?.ready && scene.kind === admittedOwner.kind && scene.ref === admittedOwner.ref
              && scene.visitId === admittedOwner.visitId
              && (scene.kind !== 'media' || this.#mediaVisit(deviceId) === admittedVisit)
              && this.#ports.hasActiveCall(deviceId) === false;
          }
          const newArt = scene?.kind === 'art' && scene.ref && scene.ref !== baseline?.ref;
          return (this.#ports.tracker.ownerGeneration?.(deviceId) ?? 0) === ownerGeneration && !newArt && !this.#occupied(deviceId) && this.#ports.hasActiveCall(deviceId) === false;
        };
        if (switching && !guardAmbience()) return finish('skipped', 'new-owner');
        const query = selected.tier === 'showtime' ? { queue: selected.ref } : { display: selected.ref };
        const sent = await this.#ports.wakeAndLoad.execute(deviceId, query, { guardAmbience, dispatchId: id, deferredRetry: false, sendKind: 'ambience', origin: { kind: 'routine', name: 'Room ambience' } });
        if (!sent?.ok || sent.dispatchId !== id || sent.superseded) return finish('failed', 'delivery-failed');
      }
      const confirmed = await this.#waitFor(() => {
        if (selected.tier === 'showtime') {
          const snapshot = this.#snapshot(deviceId);
          const record = this.#ports.sessions.getSnapshot(deviceId);
          return Date.parse(record?.lastSeenAt) > deliveredAt && matchesVideoVisit(snapshot, selected.playables);
        }
        const state = this.#ports.tracker.current(deviceId);
        return state?.lastSeen > deliveredAt && state.scene?.ready && state.scene.ref === selected.ref && state.scene.kind === selected.tier;
      });
      return confirmed ? finish('started') : finish('failed', 'confirmation-timeout');
    } catch (error) {
      this.#ports.logger?.warn?.('ambience.start.error', { deviceId, error: error.message });
      return finish('failed', 'error');
    }
  }
}
