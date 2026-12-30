/**
 * A saved query as the model has it: what it holds and when, and nothing of who asks.
 *
 *   Query     { id, title, cover?, audio?, choose: all | first, once?, entries, refused? }
 *   Entry     { id, kind, when?: Condition[], priority?, rule?: Rule, audio?, role?, query?, entries?, line }
 *   Rule      { keep?: Filter[], order?, per?: ask | day | week | month, take? }  for the titles of this entry
 *   Condition { type, ...options }   all of an entry's must hold
 *   Moment    { now: Date, timeZone, household }
 *
 * `line`: the entry as its file has it, for the source of its kind alone. Some words of a
 * line are also words of an entry (the `id` of a `list` is the list's), so they stay apart.
 * An entry is known by its place in the file, or by its `key`. The watch history of cards
 * goes by that place (`titlecard:<query>:<index>`).
 *
 * See __docs/reference/content/queries.md.
 *
 * @module content-catalog/domain/queries/query
 */
import { lineTypeOf } from '../titleLines.mjs';
import { daysIn } from '../services/dayWords.mjs';

/** What the log may call a query, or an entry of one: one person's own keeps its name to itself. */
export function nameInLog(id) {
  return typeof id === 'string' ? id.replace(/^(query:)?~[^:]*/, '$1own') : id;
}

const kindOf = (line) => (line?.type === 'titlecard' ? 'titlecard' : line?.query ? 'query' : lineTypeOf(line));

function conditionsOf(line) {
  const when = Array.isArray(line.when) ? line.when : line.when ? [line.when] : [];
  // `days:` with no day in it keeps nothing out.
  const { keys, unknown } = daysIn(line.days);
  const days = keys.length || unknown.length ? [{ type: 'days', days: line.days }] : [];
  return [...days, ...when];
}

/** A card before all else opens, one after all else closes, any other divides. */
function roleAt(kinds, index) {
  const others = kinds.flatMap((kind, i) => (kind === 'titlecard' ? [] : [i]));
  if (!others.length || index < others[0]) return 'opening';
  return index > others.at(-1) ? 'closing' : 'divider';
}

function entriesOf(lines, idAt) {
  const kinds = lines.map(kindOf);
  return lines.map((line, index) => {
    const id = idAt(line?.key ?? index);
    const kind = kinds[index];
    const when = conditionsOf(line ?? {});
    return {
      id,
      kind,
      ...(when.length && { when }),
      ...(line?.priority != null && { priority: line.priority }),
      ...(line?.rule != null && { rule: line.rule }),
      ...(line?.audio && { audio: line.audio }),
      ...(kind === 'titlecard' && { role: line.role ?? roleAt(kinds, index) }),
      ...(kind === 'query' && { query: line.query }),
      ...(kind === 'group' && { choose: line.choose ?? 'all', entries: entriesOf(line.items ?? [], (at) => `${id}.${at}`) }),
      line,
    };
  });
}

/** Its reviews were made without music, so with any it plays nothing at all. */
const refusalOf = (file, lines) => (
  lines.some((line) => (line?.source || line?.type) === 'reviewed-rotation') && (file.audio || lines.some((line) => line?.audio))
    ? 'reviewed-rotation with audio' : null);

/**
 * @param {string} id - the query's name
 * @param {Object} file - as SavedQueryService answers it
 */
export function queryOf(id, file) {
  const lines = Array.isArray(file?.items) ? file.items : [];
  const base = { id, title: file?.title ?? id, choose: file?.choose ?? 'all', ...(file?.once && { once: true }) };
  const refused = refusalOf(file ?? {}, lines);
  if (refused) return { ...base, entries: [], refused };
  return {
    ...base,
    ...(file?.cover != null && { cover: file.cover }),
    ...(file?.audio && { audio: file.audio }),
    entries: entriesOf(lines, (at) => `${id}:${at}`),
  };
}
