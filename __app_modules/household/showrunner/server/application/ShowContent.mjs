import { showReferences } from '../domain/parseShow.mjs';

const FOUND_MS = 5 * 60_000;
const MISSING_MS = 20_000;
const UNKNOWN_MS = 5000;

const byTitle = (a, b) => (a.title ?? a.id).localeCompare(b.title ?? b.id, undefined, { sensitivity: 'base', numeric: true });
const facts = (item) => ({
  title: item?.title ?? null, image: item?.thumbnail ?? null, duration: Number.isFinite(item?.duration) ? item.duration : null,
});

/**
 * Looks up what a show points at: the items of a board, whether a film or a
 * score is there, whether a look exists. Answers are kept a few minutes. A slow
 * library never holds up the page: its answer is kept for the next read.
 */
export class ShowContent {
  #catalog; #looks; #clock; #scheduler; #logger; #known = new Map(); #running = new Map();

  constructor({ catalog, looks, clock, scheduler, logger }) {
    this.#catalog = catalog; this.#looks = looks; this.#clock = clock; this.#scheduler = scheduler; this.#logger = logger;
  }

  async resolve(raw, { limitMs = 1500 } = {}) {
    const refs = this.#entries(raw);
    const pending = refs.map(([kind, ref]) => this.#lookUp(kind, ref)).filter(Boolean);
    if (pending.length && limitMs > 0) {
      await this.#scheduler.withDeadline(Promise.all(pending), { milliseconds: limitMs }).catch(() => {});
    }
    return this.known(raw);
  }

  /** What is already known, asking nobody. */
  known(raw) {
    const resolved = { boards: {}, items: {}, looks: {} };
    for (const [kind, ref] of this.#entries(raw)) {
      const entry = this.#known.get(`${kind} ${ref}`);
      if (entry?.value) resolved[kind][ref] = entry.value;
    }
    return resolved;
  }

  /** An item of this board would not play: read the board again next time. */
  forgetBoard(ref) { const entry = this.#known.get(`boards ${ref}`); if (entry) entry.until = 0; }

  #entries(raw) {
    return Object.entries(showReferences(raw)).flatMap(([kind, refs]) => refs.map((ref) => [kind, ref]));
  }

  #lookUp(kind, ref) {
    const key = `${kind} ${ref}`;
    if (this.#running.has(key)) return this.#running.get(key);
    const entry = this.#known.get(key);
    if (entry && entry.until > this.#clock.now()) return null;
    const work = this[{ boards: 'board', items: 'item', looks: 'look' }[kind]](ref).catch((error) => {
      this.#logger.warn?.('showrunner.content.check-failed', { kind, ref, error: error.message });
      return null;
    }).then((value) => {
      const good = value?.state === 'found' && !(kind === 'boards' && !value.items.length);
      const keep = !value ? UNKNOWN_MS : good ? FOUND_MS : MISSING_MS;
      // No answer this time, or a board that is suddenly empty (a library that is away says so): what was known stands.
      const stands = !value || (kind === 'boards' && !good && entry?.value?.items.length);
      this.#known.set(key, { value: (stands ? entry?.value : value) ?? null, until: this.#clock.now() + keep });
      this.#running.delete(key);
    });
    this.#running.set(key, work);
    return work;
  }

  async board(ref) {
    const resolution = await this.#catalog.resolve(ref);
    const items = resolution ? await this.#catalog.resolvePlayables(resolution, ref) : [];
    return { state: 'found', items: (items ?? []).filter((item) => item?.id).map((item) => ({ id: String(item.id), ...facts(item) })).sort(byTitle) };
  }

  async item(ref) {
    const resolution = await this.#catalog.resolve(ref);
    if (!resolution) return { state: 'missing' };
    const { item, presence } = await this.#catalog.findItem(resolution, ref);
    if (presence === 'missing') return { state: 'missing' };
    return item ? { state: 'found', ...facts(item) } : null;
  }

  async look(ref) {
    const answer = await this.#looks.getPreset(ref.slice(4));
    if (answer?.kind === 'not_found') return { state: 'missing' };
    if (answer?.kind !== 'found') return null;
    const picture = answer.value?.thumbnail ?? (await this.item(ref).catch(() => null))?.image;
    return { state: 'found', title: answer.value?.title ?? answer.value?.label ?? null, image: picture ?? null, music: answer.value?.music?.queue ? answer.value.music : null };
  }
}
