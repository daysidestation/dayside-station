// browse/arrangeEdits.js
// The changes somebody makes on Arrange. Pure. Each is a rule and not a result, so it can
// be made again on what the server has now: `apply` answers what is there after it, or null
// when what it is about is gone. `say` is what it did, for the notice.
//
// kind 'tabs': the whole list of tabs is sent; `apply` takes the answer of GET display-tabs.
// kind 'display': one display's settings; `apply` takes those, and `over` the display in the list.
// kinds 'make', 'delete' and 'undo' are requests of their own.
import { cannotChange, refusalOf } from '../shared/refusal.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const clamp = (n, most) => Math.max(0, Math.min(most, n));

/** The list with the entry at `from` standing at `to`. */
export function moved(list, from, to) {
  const next = [...list];
  next.splice(clamp(to, list.length - 1), 0, ...next.splice(from, 1));
  return next;
}
const way = (from, to) => (to < from ? 'up' : 'down');

const tabs = (say, apply, more) => ({ kind: 'tabs', say, apply: (all) => { const next = apply(all.tabs); return next && { ...all, tabs: next }; }, ...more });
/** A change to one tab. */
const onTab = (id, say, change) => tabs(say, (list) => (list.some((tab) => tab.id === id) ? list.map((tab) => (tab.id === id ? { ...tab, ...change(tab) } : tab)) : null));

const nameOf = (title) => title.title ?? 'Untitled';

let made = 0;
/** An id for what the server has not named yet. */
const unnamed = () => `new:${made += 1}`;
export const isUnnamed = (id) => String(id).startsWith('new:');

/** `more`: what else is known of it before the server answers, such as that it is theirs alone. */
export const addTab = (name, more = {}) => {
  const id = unnamed();
  return tabs(`Added ${name}`, (list) => [...list.filter((tab) => tab.id !== id), { id, name, up: null, hidden: false, now: true, until: null, from: null, displays: [], ...more }], { adds: 'tab', name });
};
export const renameTab = (tab, name) => onTab(tab.id, `Renamed ${tab.name} to ${name}`, () => ({ name }));
export const moveTab = (tab, from, to) => tabs(`Moved ${tab.name} ${way(from, to)}`, (list) => {
  const at = list.findIndex(({ id }) => id === tab.id);
  return at < 0 ? null : moved(list, at, to);
});
/** Anybody may have taken it away already: that is as good. */
export const removeTab = (tab) => tabs(`Removed ${tab.name}. Its displays are kept`, (list) => list.filter(({ id }) => id !== tab.id));

/** When something is shown: `{up, hidden}`. */
const whenOf = ({ up, hidden }) => (hidden ? 'is hidden' : up ? 'is shown on certain dates' : 'is always shown');
export const showTab = (tab, when) => onTab(tab.id, `${tab.name} ${whenOf(when)}`, () => ({ ...when, now: true, until: null, from: null }));

export const putOn = (display, tab) => onTab(tab.id, `Put ${display.name} on ${tab.name}`, ({ displays }) => ({ displays: displays.includes(display.id) ? displays : [...displays, display.id] }));
export const takeOff = (display, tab) => onTab(tab.id, `Took ${display.name} off ${tab.name}`, ({ displays }) => ({ displays: displays.filter((id) => id !== display.id) }));
export const moveDisplay = (display, tab, from, to) => onTab(tab.id, `Moved ${display.name} ${way(from, to)}`, ({ displays }) => {
  const at = displays.indexOf(display.id);
  return { displays: at < 0 ? displays : moved(displays, at, to) };
});

/** `title`: what stands on it from the start. */
export function makeDisplay(name, tab, title = null) {
  const id = unnamed();
  return {
    kind: 'make', adds: 'display', name, id, ...(title && { title: title.id, holds: true }), say: title ? `Made ${name} with ${nameOf(title)}` : `Made ${name}`, body: { name, tabs: tab ? [tab.id] : [], ...(title && { pins: [title.id] }) },
    apply: (all) => ({
      ...all,
      displays: [...all.displays.filter((display) => display.id !== id), { id, name, up: null, now: true, until: null, from: null, total: title ? 1 : 0, titles: title ? [title] : [] }],
      tabs: all.tabs.map((each) => (each.id === tab?.id && !each.displays.includes(id) ? { ...each, displays: [...each.displays, id] } : each)),
    }),
  };
}
export const deleteDisplay = (display) => ({
  kind: 'delete', id: display.id, say: `Deleted ${display.name}`,
  apply: (all) => (all.displays.some(({ id }) => id === display.id) ? {
    ...all, displays: all.displays.filter(({ id }) => id !== display.id),
    tabs: all.tabs.map((tab) => ({ ...tab, displays: tab.displays.filter((id) => id !== display.id) })),
  } : null),
});
/** `on`: `{title, id, holds}` of the change undone, when it was about one title. */
export const undoOf = ({ revision, before, say, on }) => ({ kind: 'undo', revision, before, say, ...(on && { ...on, holds: !on.holds }), apply: (all) => all });

const ON_A_ROW = 3;
/** The list with one display as its settings say it is now. */
export function listedWith(all, { revision, id, name, up, now, until, from, total, titles, tabs: on }) {
  const display = { id, name, up, now, until, from, total, titles: titles.slice(0, ON_A_ROW) };
  const known = all.displays.some((each) => each.id === id);
  return {
    ...all, revision, displays: known ? all.displays.map((each) => (each.id === id ? display : each)) : [...all.displays, display],
    tabs: all.tabs.map((tab) => (tab.displays.includes(id) === on.includes(tab.id) ? tab
      : { ...tab, displays: on.includes(tab.id) ? [...tab.displays, id] : tab.displays.filter((each) => each !== id) })),
  };
}

// ---- One display's settings ----
/** `change`: of the settings; `seen`: of the display in the list, for what shows there too. */
const onDisplay = (id, say, change, seen = null) => ({
  kind: 'display', id, say,
  apply: (settings) => inOrder({ ...settings, ...change(settings) }),
  over: (all) => (all.displays.some((each) => each.id === id) ? (seen ? { ...all, displays: all.displays.map((each) => (each.id === id ? { ...each, ...seen } : each)) } : all) : null),
});
/** The pinned titles first, in their order, as the server puts them. */
function inOrder(settings) {
  const { pins, titles } = settings;
  const byId = new Map(titles.map((title) => [title.id, title]));
  return { ...settings, titles: [...pins.flatMap((id) => byId.get(id) ?? []), ...titles.filter(({ id }) => !pins.includes(id))] };
}

export const renameDisplay = ({ id, name }, next) => onDisplay(id, `Renamed ${name} to ${next}`, () => ({ name: next }), { name: next });
export const setTurn = ({ id, name }, turn) => onDisplay(id, `${name} ${{ never: 'keeps its order', daily: 'changes every day', weekly: 'changes every Monday' }[turn]}`, () => ({ turn }));
export const setRows = ({ id, name }, rows) => onDisplay(id, `${name} has ${rows === 2 ? 'two rows' : 'one row'}`, () => ({ rows }));
export function showDisplay({ id, name }, up) {
  const when = { up, now: true, until: null, from: null };
  return onDisplay(id, `${name} ${whenOf({ up })}`, () => when, when);
}
export const sameLine = same;
/** With one more title. One that is not among those listed may be further on: it is counted only when all are listed. */
const oneMore = ({ titles, total }, title) => (titles.length < total || titles.some((each) => each.id === title.id) ? total : total + 1);
/** Said of a change about one title: whether that is on the display after it. */
const about = (title, holds, edit) => ({ ...edit, title: title.id, holds });
/** `tried`: the line with what it reads and how many titles it brings, as the server says. */
export const addLine = ({ id, name }, { line, lists, count }, said) => onDisplay(id, `Added ${said} to ${name}`, ({ lines }) => (
  lines.some((each) => same(each.line, line)) ? {} : { lines: [...lines, { line, lists, count }] }));
/** One title by its name: with the others chosen so, and back when it was left out. */
export const addTitle = ({ id, name }, title) => about(title, true, onDisplay(id, `Added ${nameOf(title)} to ${name}`, ({ lines, titles, total, leaveOut: out }) => {
  const at = lines.findIndex(({ line }) => line.type === 'titles');
  const chosen = lines[at] ?? { line: { type: 'titles', ids: [] }, lists: [], count: 0 };
  const more = chosen.line.ids.includes(title.id) ? chosen : { ...chosen, line: { ...chosen.line, ids: [...chosen.line.ids, title.id] }, count: (chosen.count ?? 0) + 1 };
  const here = titles.some((each) => each.id === title.id);
  return {
    lines: at < 0 ? [...lines, more] : lines.map((each, i) => (i === at ? more : each)),
    leaveOut: out.filter((each) => each.id !== title.id), titles: here ? titles : [...titles, title], total: oneMore({ titles, total }, title),
  };
}));
export const takeLine = ({ id }, { line }, name) => onDisplay(id, `Took out ${name}`, ({ lines }) => ({ lines: lines.filter((each) => !same(each.line, line)) }));

const pinnedWords = (title) => `${nameOf(title)} stays at the front`;
export const pinTitle = ({ id }, title) => onDisplay(id, pinnedWords(title), ({ pins }) => ({ pins: pins.includes(title.id) ? pins : [...pins, title.id] }));
export const unpinTitle = ({ id }, title) => onDisplay(id, `${nameOf(title)} no longer stays at the front`, ({ pins }) => ({ pins: pins.filter((each) => each !== title.id) }));
/**
 * The order by hand is the order of the pins, and nothing else. A pinned title moves among them; one that is not is
 * pinned, alone: where it is put down among them, else as the last.
 */
export function moveTitle({ id, pins: was }, title, from, to) {
  const pinned = was.includes(title.id);
  return onDisplay(id, pinned ? `Moved ${nameOf(title)} ${way(from, to)}` : pinnedWords(title), ({ titles, pins }) => {
    const rest = pins.filter((each) => each !== title.id);
    // Pins further on than the titles read, or that nothing holds just now, are not on the page.
    const seen = titles.map((each) => each.id).filter((each) => rest.includes(each));
    const above = seen[Math.min(to, seen.length) - 1];
    const at = !pinned && to >= seen.length ? rest.length : above ? rest.indexOf(above) + 1 : 0;
    return { pins: [...rest.slice(0, at), title.id, ...rest.slice(at)] };
  });
}
const without = (title) => ({ titles, pins, leaveOut: out, total }) => ({
  titles: titles.filter((each) => each.id !== title.id), pins: pins.filter((each) => each !== title.id),
  total: titles.some((each) => each.id === title.id) ? total - 1 : total,
  leaveOut: out.some((each) => each.id === title.id) ? out : [...out, { id: title.id, title: title.title }],
});
/** Whatever brings it later, it stays off: the words say so. */
export const leaveOut = ({ id, name }, title) => about(title, false, onDisplay(id, `Left ${nameOf(title)} out of ${name} from now on`, without(title)));
/** From a title's own menu: at the front of a display. */
export const putTitle = ({ id, name }, title) => about(title, true, onDisplay(id, `Put ${nameOf(title)} on ${name}`, ({ titles, pins, leaveOut: out, total }) => ({
  pins: [title.id, ...pins.filter((each) => each !== title.id)], leaveOut: out.filter((each) => each.id !== title.id),
  ...(titles.some((each) => each.id === title.id) ? {} : { titles: [title, ...titles], total: oneMore({ titles, total }, title) }),
})));
export const putBack = ({ id }, title) => onDisplay(id, `Put back ${nameOf(title)}`, ({ leaveOut: out }) => ({ leaveOut: out.filter((each) => each.id !== title.id) }));

const sent = ({ name, up, turn, rows, pins, leaveOut: out, lines }) => ({ name, up, turn, rows, pins, leaveOut: out.map(({ id }) => id), lines: lines.map(({ line }) => line) });
/** What to send for one display: only what differs. Null when nothing does. */
export function settingsBody(was, now) {
  const [old, next] = [sent(was), sent(now)];
  const keys = Object.keys(next).filter((key) => !same(old[key], next[key]));
  return keys.length ? Object.fromEntries(keys.map((key) => [key, next[key]])) : null;
}

/** What to send for the whole list: of each tab only what differs. Null when nothing does. */
export function tabsBody(was, now) {
  const before = new Map(was.tabs.map((tab) => [tab.id, tab]));
  const list = now.tabs.map((tab) => {
    const old = before.get(tab.id);
    if (!old) return { name: tab.name, displays: tab.displays };
    return { id: tab.id, ...Object.fromEntries(['name', 'up', 'hidden', 'displays'].filter((key) => !same(old[key], tab[key])).map((key) => [key, tab[key]])) };
  });
  return same(was.tabs.map(({ id }) => ({ id })), list) ? null : { tabs: list };
}

const somebody = 'Somebody else changed this in the meantime';
const HOW = { added: 'is new', changed: 'has changed', moved: 'was moved', gone: 'is gone' };
/** What a 409 says has changed, in a sentence. */
export function whatChanged(changed) {
  if (!changed?.length) return `${somebody}.`;
  const said = changed.slice(0, 3).map(({ tab, name, how }) => `${tab ? 'the tab ' : ''}${name} ${HOW[how] ?? HOW.changed}`);
  const rest = changed.length - said.length;
  return `${somebody}: ${[...said, ...(rest ? [`${rest} more`] : [])].join(', ')}.`;
}

/** Whether what a change adds is among what is new since: then its answer was lost on the way. */
export const isAdded = ({ adds, name }, changed) => Boolean(adds && changed?.some((one) => one[adds] && one.name === name && one.how === 'added'));

/** Why a change could not be saved, for the notice. */
export function whyNot(error) {
  const { status, body, gone } = error ?? {};
  if (gone || body?.code === 'DISPLAY_NOT_FOUND' || body?.code === 'TAB_NOT_FOUND') return 'It is not there any more.';
  if (body?.code === 'ARRANGEMENT_CHANGED') return whatChanged(body.changed);
  if (body?.code === 'NOTHING_TO_UNDO') return 'It is too late to undo it.';
  if (body?.code === 'DISPLAYS_UNREADABLE' || body?.code === 'CANNOT_CHECK' || body?.code === 'HALF_SAVED' || body?.code === 'INVALID_ARRANGEMENT' || body?.code === 'INVALID_LINE' || body?.code === 'NOBODY_SIGNED_IN') return `${body.error}.`;
  const refused = cannotChange(refusalOf({ status }), 'what is on display');
  if (refused) return `${refused}.`;
  if (!status || error.restart) return 'The server did not answer.';
  return 'The server could not save it.';
}
