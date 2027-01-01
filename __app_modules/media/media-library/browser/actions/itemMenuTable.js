// actions/itemMenuTable.js
// Addendum item 7 (2026-11-26): one menu table. Every item menu — a search
// row's ⋯ (desktop dropdown and phone sheet), a Browse row's ⋯, the ⋯ on a
// start-page tile / Played earlier / Now-on card (household/ItemMenu.jsx) and
// Move to… (shell/MoveToMenu.jsx) and the info view's More ⋯
// (browse/DetailView.jsx) — takes its entries and their words from
// here, keyed by the item's kind and the surface, so a label can never drift
// between two menus again ("Play now" on a tile vs "Play Now" on a row).
//
// Pure data: each surface renders the entries with its own Menu chrome and
// fires `kind` through its own verb runner.

import { ITEM_VERBS } from '../shared/itemVerbs.js';

const { verb: PLAY } = ITEM_VERBS.unknown;

/** The words for each verb, once. `on` is " on <screen>" when the verbs go there. */
export const MENU_LABELS = Object.freeze({
  playNow: (verb = PLAY) => `${verb} Now`,
  playHere: (verb = PLAY) => `${verb} here`,
  shuffle: 'Shuffle',
  playNext: (on = '', verb = PLAY) => `${verb} Next${on}`,
  playNextFront: 'At the very front',
  playFirst: (on = '', verb = PLAY) => `${verb} First${on}`,
  add: (on = '') => `Add to Queue${on}`,
  playOn: (verb = PLAY) => `${verb} on…`,
  readHere: `${ITEM_VERBS.reading.verb} here`,
  readOn: (name) => `${ITEM_VERBS.reading.verb} on ${name}`,
  anotherScreen: 'Another screen…',
  showBrieflyOn: 'Show briefly on…',
  more: 'More',
  addOn: 'Add on…',
  openWindow: 'Open in a new window',
  quality: 'Quality…',
  details: 'Open detail',
  openScreen: (name) => `Open ${name}`,
  favourite: 'Add to favourites',
  unfavourite: 'Remove from favourites',
  putOnDisplay: 'Put on display…',
  watched: 'Mark watched',
  unwatched: 'Mark unwatched',
  hide: 'Remove from household list',
  moveUp: 'Move up',
  moveDown: 'Move down',
  removeFromQueue: 'Remove from queue',
  moveHeading: 'Move this playback to',
  fromStart: 'From the start',
  fromEarlier: (place) => `From ${place}`,
});

/** "42:10" / "1:02:03" for a playhead in seconds. */
function clock(seconds) {
  const t = Math.max(0, Math.floor(seconds));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/**
 * PLAY names the resume point (jellyfin study rec 10, owner-approved
 * 2026-11-27): "Resume on Office Screen" and "42:10".
 * Two parts, because the device's name may be cut and the time may not
 * (browse/ItemActionRow.jsx draws them). `time` is null with no point to name.
 */
export function resumeLabel(words, seconds) {
  return { words, time: Number.isFinite(seconds) && seconds > 0 ? clock(seconds) : null };
}

/**
 * The kinds the table knows: a playable leaf, a collection, a still to show, and what is read (lib/reading.js):
 * `pages`, or `unplayable` for an ebook or a series of issues. A `game` is only sent to a screen, and a console (`games`)
 * only opens as a list.
 */
export function menuItemKind({ collection = false, show = false, reading = null, game = false, games = false } = {}) {
  if (game) return 'game';
  if (games) return 'unplayable';
  if (reading) return reading === 'pages' ? 'pages' : 'unplayable';
  if (show) return 'show';
  return collection ? 'collection' : 'leaf';
}

// Which verbs each surface offers, in order. '|' is a divider. Entries whose
// condition fails are dropped (below), so one row serves every kind.
const SURFACES = Object.freeze({
  // A search or Browse result row's ⋯ (the row itself only ever opens).
  row: ['continue', 'openScreen', 'playNow', 'playHere', 'shuffle', 'playNext', 'playFirst', 'add', 'playOn', 'addOn', 'openWindow', '|', 'details', 'quality', '|', 'keep', '|', 'favourite', 'putOnDisplay', 'watched', 'unwatched', 'hide'],
  // A tile, Played earlier row or Now-on card (household/ItemMenu.jsx).
  tile: ['continue', 'openScreen', 'playNow', 'playHere', 'shuffle', 'playNext', 'playFirst', 'add', 'playOn', 'addOn', 'openWindow', 'quality', 'details', '|', 'keep', '|', 'favourite', 'putOnDisplay', 'watched', 'unwatched', 'hide'],
  // Any title where it is drawn: a right-click, a press and hold, the menu key (household/TitleMenu.jsx).
  title: ['continue', 'openScreen', 'playNow', 'playHere', 'shuffle', 'playNext', 'playFirst', 'add', 'playOn', 'addOn', 'openWindow', 'quality', 'details', '|', 'keep', '|', 'favourite', 'putOnDisplay', 'watched', 'unwatched', 'hide'],
  // The info view's More ⋯ (owner ruling 2026-11-26): row 1 there is PLAY,
  // Play here and Play on…, so More holds everything else — the queue verbs
  // (named for the screen they go to; this replaces the old caption line),
  // Show briefly on…, Quality…, then the household verbs.
  detail: ['fromStart', 'fromEarlier', 'shuffleOn', 'playNext', 'playFirst', 'add', 'addOn', '|', 'openWindow', 'showBriefly', '|', 'quality', '|', 'keep', '|', 'favourite', 'putOnDisplay', 'watched', 'unwatched'],
  // A queue row's ⋯ on Now Playing / a Remote (ruling 2026-11-27): the row
  // itself opens the info view, so the queue edits live here.
  queue: ['jump', 'moveUp', 'moveDown', 'remove', '|', 'openWindow', 'details'],
});

// Something to read, and a game, is never played here or queued, on any surface. A game has the one way its page has.
const ONLY_OPENED = Object.freeze(['read', 'readOn', 'readHere', 'game', 'openScreen', 'playOn', 'openWindow', 'details', '|', 'favourite', 'putOnDisplay', 'hide']);

/**
 * The entries of one item menu.
 * @param {object} p
 * @param {'row'|'tile'|'title'|'detail'|'queue'} p.surface
 * @param {'leaf'|'collection'|'show'|'pages'|'unplayable'|'game'} p.kind
 * @param {{ elsewhere?: boolean, short?: string|null, sentence?: string|null, ask?: boolean, note?: string|null, read?: object }} [p.where]
 *   where ▶ goes: `sentence` is the Play Now words when it goes to a screen; `ask`: nowhere is chosen yet; `note`: what
 *   to say of a screen that does not report; `read`: where Read goes (habits/useReadWhere.js)
 * @param {{ name: string }|null} [p.playingOn] the screen this item is on right now (item 5)
 * @param {string|null} [p.continueLabel] "Continue S2E7", when there is a next part
 * @param {boolean} [p.favourite]
 * @param {boolean|null} [p.watched] true/false when known, null when not
 * @param {boolean} [p.removable] shown in a household list
 * @param {boolean} [p.quality] the item takes quality overrides
 * @param {boolean} [p.displayable] this person may put it on display (browse/PutOnDisplay.jsx)
 * @param {{ verb: string, onScreen: string }} [p.verbs] the item's own (shared/itemVerbs.js)
 * @param {boolean} [p.windows] this device has windows (cast/useOpenWindow.js)
 * @param {boolean} [p.household] offer the household verbs at all (favourite, watched, hide)
 * @param {boolean} [p.shuffle] false for a collection that plays in its own order (kind-labels offersShuffle)
 * @param {boolean} [p.resumable] PLAY resumes a saved spot: More offers From the start
 * @param {string|null} [p.earlier] a place from before the item was finished, in words ("40:00 on Den TV")
 * @param {{ current?: boolean, first?: boolean, last?: boolean }|null} [p.queue] a queue row's place (surface 'queue')
 * @param {Array<{kind:string,label:string}>} [p.keep] Keep on Phone entries for this item
 *   (cast/phoneKeeps.js keepEntries: keep / cancel / remove, one per phone install)
 * @returns {Array<{ kind: string, label: string, hold?: string, note?: string }|{ divider: true }>}
 */
export function itemMenuEntries({
  surface, kind = 'leaf', where = {}, playingOn = null, continueLabel = null,
  favourite = false, watched = null, removable = false, quality = false, household = true, keep = [], resumable = false,
  queue = null, shuffle = true, displayable = false, windows = false, earlier = null, verbs = ITEM_VERBS.unknown,
}) {
  const onlyOpened = ['pages', 'unplayable', 'game'].includes(kind);
  const order = onlyOpened ? ONLY_OPENED : SURFACES[surface];
  if (!order) throw new Error(`itemMenuEntries: unknown surface ${surface}`);
  const elsewhere = !!where.elsewhere && !!where.short;
  const on = elsewhere ? ` on ${where.short}` : '';
  const collection = kind === 'collection';
  const atTitle = surface === 'title';
  const note = where.note ? { note: where.note } : null;
  // A queue plays, whatever is in it; photos are shown in it.
  // What is listened to is still played next; photos are shown next.
  const queueVerb = verbs.onScreen === verbs.verb ? PLAY : verbs.onScreen;
  const entry = {
    continue: continueLabel ? { kind: 'continue', label: `${continueLabel}${atTitle ? on : ''}`, ...note } : null,
    fromStart: resumable ? { kind: 'fromStart', label: MENU_LABELS.fromStart } : null,
    fromEarlier: earlier ? { kind: 'fromEarlier', label: MENU_LABELS.fromEarlier(earlier) } : null,
    openScreen: playingOn?.name ? { kind: 'openScreen', label: MENU_LABELS.openScreen(playingOn.name) } : null,
    // At a title "Play on…" stands first when nowhere is chosen: that is what Play Now would do.
    playNow: atTitle && where.ask ? null : { kind: 'playNow', label: elsewhere && where.sentence ? where.sentence : MENU_LABELS.playNow(verbs.verb), ...note },
    game: kind === 'game' ? { kind: 'playNow', label: elsewhere && where.sentence ? where.sentence : MENU_LABELS.playOn(verbs.onScreen), ...note } : null,
    read: kind === 'pages' && where.read && !where.read.asks ? { kind: 'read', label: where.read.label, ...note } : null,
    // Each screen by its name: sending it there is one press.
    readOn: kind === 'pages' ? (where.read?.screens ?? []).map(({ id, name, note: now }) => ({ kind: `readOn:${id}`, label: MENU_LABELS.readOn(name), ...(now ? { note: now } : {}) })) : null,
    readHere: kind === 'pages' && (where.read?.elsewhere || where.read?.asks) ? { kind: 'readHere', label: MENU_LABELS.readHere } : null,
    playHere: elsewhere || (atTitle && where.ask) ? { kind: 'playHere', label: MENU_LABELS.playHere(verbs.verb) } : null,
    shuffle: collection && shuffle ? { kind: 'shuffle', label: MENU_LABELS.shuffle } : null,
    // The info view names its Shuffle's destination like its queue verbs.
    shuffleOn: collection && shuffle ? { kind: 'shuffle', label: `${MENU_LABELS.shuffle}${on}` } : null,
    playNext: { kind: 'playNext', label: MENU_LABELS.playNext(on, queueVerb), hold: 'playFirst' },
    playFirst: { kind: 'playFirst', label: MENU_LABELS.playFirst(on, queueVerb) },
    add: { kind: 'add', label: MENU_LABELS.add(on) },
    playOn: { kind: 'playOn', label: kind === 'pages' && where.read?.screens?.length ? MENU_LABELS.anotherScreen : MENU_LABELS.playOn((kind === 'show' ? ITEM_VERBS.photos : kind === 'pages' ? ITEM_VERBS.reading : verbs).onScreen) },
    addOn: { kind: 'addOn', label: MENU_LABELS.addOn },
    openWindow: windows ? { kind: 'openWindow', label: MENU_LABELS.openWindow } : null,
    showBriefly: { kind: 'showBrieflyOn', label: MENU_LABELS.showBrieflyOn },
    quality: quality ? { kind: 'quality', label: MENU_LABELS.quality } : null,
    details: { kind: 'details', label: MENU_LABELS.details },
    favourite: household ? { kind: favourite ? 'unfavourite' : 'favourite', label: favourite ? MENU_LABELS.unfavourite : MENU_LABELS.favourite } : null,
    putOnDisplay: displayable ? { kind: 'putOnDisplay', label: MENU_LABELS.putOnDisplay } : null,
    watched: household && !collection && watched !== true ? { kind: 'watched', label: MENU_LABELS.watched } : null,
    unwatched: household && !collection && watched !== false ? { kind: 'unwatched', label: MENU_LABELS.unwatched } : null,
    hide: household && removable ? { kind: 'hide', label: MENU_LABELS.hide } : null,
    jump: queue && !queue.current ? { kind: 'playNow', label: MENU_LABELS.playNow(verbs.verb) } : null,
    moveUp: queue && !queue.first ? { kind: 'moveUp', label: MENU_LABELS.moveUp } : null,
    moveDown: queue && !queue.last ? { kind: 'moveDown', label: MENU_LABELS.moveDown } : null,
    remove: queue ? { kind: 'remove', label: MENU_LABELS.removeFromQueue } : null,
  };
  if (kind === 'unplayable' || kind === 'game') entry.playOn = null;
  const out = [];
  for (const key of order) {
    if (key === '|') {
      if (out.length && !out[out.length - 1].divider) out.push({ divider: true });
      continue;
    }
    if (key === 'keep') { for (const k of Array.isArray(keep) ? keep : []) if (k?.kind && k?.label) out.push(k); continue; }
    if (entry[key]) out.push(...[entry[key]].flat());
  }
  while (out.length && out[out.length - 1].divider) out.pop();
  return out;
}

// Smart long lists (spec addendum 2026-11-26 (b)): a row or tile ⋯ shows the main
// verbs, always these, in this order; everything else is behind its More. At a title "here" is one of them: there is
// no ▶ beside it.
const MENU_TOP = Object.freeze([['continue', 'playNow'], ['playOn'], ['openWindow'], ['playNext'], ['add']]);
const TITLE_TOP = Object.freeze([['continue', 'playNow', 'playOn'], ['playHere'], ...MENU_TOP.slice(1)]);

/**
 * A row/tile menu as shown: Play (or Continue, when there is a next part),
 * Play on…, Open in a new window, Play Next and Add to Queue first; every other entry after them
 * flagged `more: true` (with its dividers, none leading, trailing or doubled).
 * The surface renders the flagged ones behind one "More (k)".
 */
export function splitItemMenu(entries = [], surface = 'row') {
  // Something to read, or a game, has few verbs: nothing to fold away.
  if (!entries.some(({ kind }) => kind === 'playNext')) return entries;
  const top = [];
  for (const choices of surface === 'title' ? TITLE_TOP : MENU_TOP) {
    const found = choices.map((kind) => entries.find((entry) => entry.kind === kind)).find(Boolean);
    if (found && !top.includes(found)) top.push(found);
  }
  const more = [];
  for (const entry of entries) {
    if (top.includes(entry)) continue;
    if (entry.divider && (more.length === 0 || more[more.length - 1].divider)) continue;
    more.push(entry.divider ? { divider: true, more: true } : { ...entry, more: true });
  }
  while (more.length && more[more.length - 1].divider) more.pop();
  return [...top, ...more];
}

/** Move to…: the heading, this page's row by its name (fleet/thisPage.js), then the screens by theirs. */
export function moveMenuEntries(screens, here) {
  return {
    heading: MENU_LABELS.moveHeading,
    entries: [{ kind: 'local', label: here }, ...screens.map((s) => ({ kind: s.id, label: s.label }))],
  };
}

export default itemMenuEntries;
