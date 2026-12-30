// browse/arrangeEdits.js
// The changes somebody makes on Arrange. Pure. Each is a rule and not a result, so it can
// be made again on what the server has now: `apply` answers what is there after it, or null
// when what it is about is gone. `say` is what it did, for the notice.
//
// kind 'tabs': the whole list of tabs is sent; `apply` takes the answer of GET display-tabs.
// kind 'display': one display's settings; `apply` takes those, and `over` the display in the list.
// kinds 'make', 'delete' and 'undo' are requests of their own.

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

let made = 0;
/** An id for what the server has not named yet. */
const unnamed = () => `new:${made += 1}`;
export const isUnnamed = (id) => String(id).startsWith('new:');

export const addTab = (name) => {
  const id = unnamed();
  return tabs(`Added ${name}`, (list) => [...list.filter((tab) => tab.id !== id), { id, name, up: null, hidden: false, now: true, until: null, from: null, displays: [] }], { adds: 'tab', name });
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

export function makeDisplay(name, tab) {
  const id = unnamed();
  return {
    kind: 'make', adds: 'display', name, say: `Made ${name}`, body: { name, tabs: tab ? [tab.id] : [] },
    apply: (all) => ({
      ...all,
      displays: [...all.displays.filter((display) => display.id !== id), { id, name, up: null, now: true, until: null, from: null, total: 0, titles: [] }],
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
export const undoOf = ({ revision, say }) => ({ kind: 'undo', revision, say, apply: (all) => all });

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
  if (gone) return 'It is not there any more.';
  if (body?.code === 'ARRANGEMENT_CHANGED') return whatChanged(body.changed);
  if (body?.code === 'NOTHING_TO_UNDO') return 'It is too late to undo it.';
  if (body?.code === 'DISPLAYS_UNREADABLE' || body?.code === 'CANNOT_CHECK' || body?.code === 'HALF_SAVED' || body?.code === 'INVALID_ARRANGEMENT' || body?.code === 'INVALID_LINE') return `${body.error}.`;
  if (status === 401 || status === 403) return 'You may not change what is on display.';
  if (!status || error.restart) return 'The server did not answer.';
  return 'The server could not save it.';
}
