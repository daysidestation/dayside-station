import { READING_ACTIONS } from '@shared-contracts/media/reading.mjs';

/**
 * The document open on a screen, from its activities: the reading activity with a `view`, the focused one first.
 *
 * { activityId, contentId, title, pages: { first, last }, pageCount, label, next, zoom, fit, layout, actions }
 *
 * `actions` are the words this viewer may send now (`controlTarget`), none without the right to control the screen.
 * Null when no document is open.
 */
export function documentOf(snapshot) {
  const found = (snapshot?.activities ?? []).map(read).filter(Boolean);
  return (found.find(({ focused }) => focused) ?? found[0])?.document ?? null;
}

/**
 * The same, from the session's `reading` block, for a screen that does not report activities yet or whose activities
 * may not be read here. It goes when the block does. The command itself is still refused where it is not allowed.
 */
export function sessionDocumentOf(snapshot) {
  const reading = snapshot?.reading;
  if (!reading) return null;
  const pages = reading.pages?.length ? reading.pages : [reading.page];
  return {
    activityId: null,
    contentId: snapshot.currentItem?.contentId ?? null,
    title: snapshot.currentItem?.title ?? null,
    pages: { first: Math.min(...pages), last: Math.max(...pages) },
    pageCount: reading.pageCount ?? null,
    label: null,
    next: null,
    zoom: reading.zoom,
    fit: reading.fit,
    layout: reading.layout,
    actions: [...READING_ACTIONS],
  };
}

/** The session says a document is on, whether or not its pages can be read here. */
export const showsDocument = (snapshot) => snapshot?.currentItem?.format === 'readable_paged';

const context = (entry, schema) => entry.contexts?.find((c) => c.schema === schema && c.version === 1)?.payload;

function read(entry) {
  if (entry.schema !== 'reading.session' || entry.version !== 1) return null;
  const view = context(entry, 'view');
  const place = entry.progress?.find(({ kind, current }) => kind === 'pages' && current != null);
  if (!view || !place) return null;
  const target = context(entry, 'controlTarget');
  return {
    focused: entry.primary || entry.focused === true,
    document: {
      activityId: entry.id,
      contentId: entry.payload.workId,
      title: entry.payload.title ?? null,
      pages: { first: place.current, last: place.to ?? place.current },
      pageCount: place.total ?? null,
      label: place.label ?? null,
      next: place.next ?? null,
      zoom: view.zoom,
      fit: view.fit,
      layout: view.layout,
      actions: target?.activityId === entry.id ? [...target.actions] : [],
    },
  };
}
