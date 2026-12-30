/**
 * Answers built from remembered titles, kept to what the current caller may see.
 *
 * A memory shared by the household is filled by reads that run without anyone's
 * limits (`unrestricted`), so one person's limits never decide what another is
 * told. Every answer made from it is then checked for whoever is asking
 * (`permitted`), by the source that owns each item, before it leaves.
 */

/** What a source's limits read of an item: keep it beside the remembered title. */
export function limitFactsOf(item) {
  const md = item?.metadata ?? {};
  const pick = (key) => item?.[key] ?? md[key];
  const facts = { labels: pick('labels') ?? pick('Label'), librarySectionID: pick('librarySectionID') ?? pick('libraryId') ?? pick('librarySectionTitle') };
  for (const key of ['contentRating', 'people', 'parentId', 'grandparentId', 'parentRatingKey', 'grandparentRatingKey']) facts[key] = pick(key);
  if (pick('seriesId') != null) facts.metadata = { seriesId: pick('seriesId') };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value != null));
}

/**
 * @param {Object} deps
 * @param {{resolve: (id: string) => {adapter: Object, localId: string}|null}} deps.registry - its sources carry `permittedContent`
 * @param {() => Object|null} deps.current - the current caller's limits; null = none
 * @param {(access: null, fn: Function) => any} deps.run - runs `fn` under these limits
 * @param {(work: Promise) => Promise} [deps.deadline] - bounds each source's check
 */
export function createCallerContent({ registry, current, run, deadline = (work) => work, logger = console }) {
  /** One row as its source would check it, or null when it cannot be: unknown source, or no facts to go by. */
  async function checkable(row, factsFor) {
    const found = registry.resolve(String(row.id));
    const source = found?.adapter;
    if (typeof source?.permittedContent !== 'function') return null;
    const facts = row.facts ?? (source.limitFactsById ? {} : await factsFor?.(row.id));
    return facts ? { row, source, item: { ...facts, id: `${source.source}:${found.localId}` } } : null;
  }

  /**
   * The rows the current caller may see, in their order. An unknown source, missing facts,
   * an error or a source that does not answer in time all mean hidden.
   * @template {{id: string, facts?: Object|null}} Row - `facts` as `factsOf` gave them when the item was read
   * @param {Row[]} rows
   * @param {{factsFor?: (id: string) => Promise<Object|null>, unanswered?: () => void}} [how] - `factsFor` reads the
   *   facts of a row that carries none; `unanswered` is called when a check failed or ran out of time, so the
   *   answer may be missing rows the caller may see
   * @returns {Promise<Row[]>}
   */
  async function permitted(rows, { factsFor = null, unanswered = () => {} } = {}) {
    const access = current();
    if (!access) return rows;
    // An error's message can name a title, and the titles can be one person's own: it is not logged.
    const hidden = (source, reason) => {
      unanswered();
      logger.warn?.('content.caller_check_failed', { source, reason });
      return null;
    };
    const checks = (await Promise.all(rows.map((row) => checkable(row, factsFor)
      .catch(() => hidden(/^[^:]+(?=:)/.exec(row.id)?.[0] ?? null, 'failed'))))).filter(Boolean);
    const kept = new Set();
    await Promise.all([...new Set(checks.map(({ source }) => source))].map(async (source) => {
      const own = checks.filter((check) => check.source === source);
      let said = false;
      // Once for a check: a source that fails says so itself (`unanswered`), and one whose time ran out may still do it later.
      const noAnswer = (reason) => { if (!said) { said = true; hidden(source.source, reason); } };
      const asked = Promise.resolve()
        .then(() => source.permittedContent(own.map(({ item }) => item), access, { unanswered: () => noAnswer('failed') }))
        .catch(() => { noAnswer('failed'); return null; });
      // What fails is dealt with above, so only the end of its time is left.
      const allowed = await Promise.resolve().then(() => deadline(asked)).catch(() => { noAnswer('timeout'); return null; });
      const items = new Set(allowed ?? []);
      for (const { row, item } of own) if (items.has(item)) kept.add(row);
    }));
    return rows.filter((row) => kept.has(row));
  }

  return {
    factsOf: limitFactsOf,
    permitted,
    limited: () => Boolean(current()),
    unrestricted: (fn) => run(null, fn),
  };
}
