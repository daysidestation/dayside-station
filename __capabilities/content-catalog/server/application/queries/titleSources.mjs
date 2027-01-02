/**
 * The sources of titles to look at: `titles`, `list`, `newest` and `films`
 * (domain/titleLines.mjs), over the content catalog; and `named`, for a kind that is the
 * name of a source: one title of that source, there to play with all that it holds. None is opened
 * here (QueryPlay.mjs).
 *
 * A source of the register is `{ find(entry, moment, { limit?, read }), ordered?, dependsOn? }` and answers
 * `{ nodes, failed, missing, asked?, until? }`; `asked`: the ids a line names, in order. `read` is the build's (SourceReads). `limit`: how many
 * titles are wanted; a source may give more. `ordered`: its order is its own, not to be shuffled.
 * It may also say `dependsOn`, the facts it goes by itself.
 *
 * @module content-catalog/application/queries/titleSources
 */
import { withArt } from '../../domain/media/mediaArt.mjs';
import { titleNode } from '../../domain/queries/nodes.mjs';

const sourceOf = (id) => String(id).split(':')[0];
const idsOf = (value) => (Array.isArray(value) ? value : [value]).filter((id) => typeof id === 'string' && id);

function rowsOf(list) {
  const rows = Array.isArray(list) ? list : Array.isArray(list?.children) ? list.children : list?.items;
  return (Array.isArray(rows) ? rows : []).filter((row) => typeof row?.id === 'string' && row.id);
}

const typeOf = (item) => item?.metadata?.type ?? item?.type ?? null;
const parentTitleOf = (item) => item?.metadata?.parentTitle ?? item?.parentTitle ?? null;

/** A title, from a list's row, from the item its source describes, or from both: the row's own words win. */
function drawn(id, own, item = null) {
  const art = withArt(own ?? {}).art;
  const its = item ? withArt(item).art : null;
  // A menu's own picture of an item stands in the frame of what the item is.
  return {
    id,
    title: own?.title ?? item?.title ?? null,
    type: typeOf(item) ?? typeOf(own),
    parentTitle: parentTitleOf(own) ?? parentTitleOf(item),
    art: { url: art.url ?? its?.url ?? null, shape: its?.shape ?? art.shape, ...((its?.fit ?? art.fit) && { fit: its?.fit ?? art.fit }) },
  };
}

/**
 * @param {Object} deps
 * @param {import('../ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
 * @param {{source: string, read: Function}|null} [deps.films] - the source of `films` lines; `read` throws when it cannot be read
 * @param {(item: Object) => Object} deps.factsOf - what a content limit reads of an item
 */
export function createTitleSources({ contentCatalog, films = null, factsOf }) {
  const titleOf = (id, own, item = null) => titleNode({ ...drawn(id, own, item), facts: factsOf(item ?? own) });
  /** The same, in the words of a list that does not say what its row is: a menu's. */
  const named = (id, row, item) => ({ ...titleOf(id, row, item), own: true });
  const resolve = (id) => contentCatalog.resolveSource(sourceOf(id), id);

  /** One entry being read: what it found missing and failed, and the ways to read. */
  function entryOf({ kind }, read) {
    const missing = [];
    const failed = [];
    const fail = (id, source, reason) => { failed.push({ type: kind, id, source, reason }); };

    /** What `work` answers; undefined, and the failure named, when it gave no answer. */
    const attempt = async (source, id, work) => {
      const { value, reason } = await read(source, work);
      if (reason) fail(id, source, reason);
      return value;
    };

    /**
     * A title from its id. `row`: what a list says of it, kept when its source cannot
     * be read. Null for an item its source does not have.
     */
    const described = async (id, row = null) => {
      const resolution = resolve(id);
      // An entry that opens an app or a screen names no source: the list's own words are all there is.
      if (!resolution && row) return named(id, row);
      const looked = resolution
        ? await attempt(sourceOf(id), id, () => contentCatalog.findItem(resolution, id, { contents: false }))
        : { presence: 'missing' };
      if (looked?.presence === 'found') return row ? named(id, row, looked.item) : titleOf(id, null, looked.item);
      if (looked?.presence === 'missing') { missing.push(id); return null; }
      if (looked) fail(id, sourceOf(id), 'unreachable');
      return row ? named(id, row) : null;
    };

    /** The titles `work` finds in a container. `work` answers null for one its source does not have. */
    const held = async (id, work) => {
      const list = await attempt(sourceOf(id), id, work);
      if (list === undefined) return [];
      if (list === null) { missing.push(id); return []; }
      // A row its source described says its type and has the picture there is. A menu's entry does not say what it is.
      return (await Promise.all(rowsOf(list).map((row) => (row.metadata?.type ? titleOf(row.id, row) : described(row.id, row))))).filter(Boolean);
    };

    return { kind, attempt, described, fail, held, answer: (nodes) => ({ nodes, failed, missing }) };
  }

  const list = async (id) => {
    const resolution = resolve(id);
    return resolution ? contentCatalog.readList(resolution, id) : null;
  };

  /** A container lists its oldest first: the last row of a source that pages, else of the whole list. */
  const newest = async (id) => {
    const resolution = resolve(id);
    if (!resolution) return null;
    const first = await contentCatalog.getListPage(resolution, id, { skip: 0, take: 1 });
    if (first && first.total <= 1) return first.items;
    const last = first ? await contentCatalog.getListPage(resolution, id, { skip: first.total - 1, take: 1 }) : null;
    if (last?.items?.length) return last.items;
    const whole = await contentCatalog.readList(resolution, id);
    return whole && rowsOf(whole).slice(-1);
  };

  const source = (find, how) => Object.freeze({ find: (entry, _moment, { read }) => find(entry.line, entryOf(entry, (from, work) => read(from, work, how))) });
  /** These ids, in their order. */
  const these = async (asked, { described, answer }) => ({ ...answer((await Promise.all(asked.map((id) => described(id)))).filter(Boolean)), asked });
  return {
    titles: source((line, entry) => these(idsOf(line.ids), entry)),
    named: source(async (line, entry) => {
      const found = await these(idsOf(line.contentId).filter((id) => sourceOf(id) === entry.kind), entry);
      return { ...found, nodes: found.nodes.map((node) => ({ ...node, whole: true })) };
    }, { whole: true }),
    list: source(async (line, { held, answer }) => answer((await Promise.all(idsOf(line.id).map((id) => held(id, () => list(id))))).flat())),
    newest: source(async (line, { held, answer }) => answer((await Promise.all(idsOf(line.ids).map((id) => held(id, () => newest(id))))).flat())),
    films: source(async (line, { attempt, fail, answer }) => {
      if (!films || (line.newest && line.notPlayedFor)) {
        fail(null, null, 'unsupported');
        return answer([]);
      }
      const filter = { libraryId: line.library, notPlayedFor: line.notPlayedFor ?? null, ratings: line.ratings ?? null, newest: line.newest ?? null };
      const found = await attempt(films.source, null, () => films.read(filter));
      return answer(rowsOf(found).map((row) => titleOf(row.id, row)));
    }),
  };
}
