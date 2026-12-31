// The server's side of Arrange for tests, in memory, with invented tabs and displays.
export const title = (id, more = {}) => ({ id: `plex:${id}`, title: `Title ${id}`, type: 'movie', parentTitle: null, art: { url: null, shape: 'tall' }, ...more });

const HOUSE = { TABS: 'api/v1/media/display-tabs', DISPLAYS: 'api/v1/media/displays', id: '' };
const OWN = { TABS: 'api/v1/media/my-display-tabs', DISPLAYS: 'api/v1/media/my-displays', id: '~' };
export const refused = (status, body) => Object.assign(new Error(`HTTP ${status}`), { status, body });

const when = { up: null, now: true, until: null, from: null };
const invented = () => ({
  tabs: [
    { id: 'one', name: 'One', hidden: false, ...when, displays: ['a', 'b', 'c'] },
    { id: 'two', name: 'Two', hidden: false, ...when, up: { from: '11-15', to: 'epiphany' }, until: '2026-01-06', displays: ['b'] },
    { id: 'three', name: 'Three', hidden: true, ...when, displays: [] },
    { id: 'four', name: 'Four', hidden: false, up: { from: '06-01', to: '08-31' }, now: false, until: null, from: '2026-06-01', displays: ['c'] },
  ],
  displays: ['a', 'b', 'c', 'd'].map((id, i) => ({
    id, name: `Display ${id.toUpperCase()}`, note: null, ...when, turn: 'never', rows: 1, lines: [{ line: { type: 'list', id: `plex:7${i}` }, lists: [{ title: `List ${id}`, type: 'collection' }], count: 9 }],
    pins: [`plex:${id}1`, `plex:${id}2`], leaveOut: [title(`${id}out`)], titles: Array.from({ length: 9 }, (_, n) => title(`${id}${n + 1}`)),
  })),
});

/** One person's own beside the household's: a display on a tab of today, one on their own tab, one that stands nowhere now. */
export const inventedOwn = () => ({
  tabs: [
    { id: 'one', name: 'One', hidden: false, ...when, displays: ['~x'] },
    { id: 'two', name: 'Two', hidden: false, ...when, displays: [] },
    { id: '~mine', name: 'Mine', hidden: false, ...when, displays: ['~y'], mine: true },
  ],
  displays: [['~x', 'Own X'], ['~y', 'Own Y'], ['~z', 'Own Z']].map(([id, name], i) => ({
    id, name, note: null, ...when, turn: 'never', rows: 1, lines: [], pins: [], leaveOut: [], titles: Array.from({ length: i + 2 }, (_, n) => title(`${id.slice(1)}${n + 1}`)),
  })),
});

/** Both sides of the server: the household's, and one person's own. `answer` asks the one the address names. */
export function bothServers(own = inventedOwn()) {
  const [house, mine] = [arrangeServer(), arrangeServer(own, OWN)];
  const isMine = (path) => path.startsWith(OWN.TABS) || path.startsWith(OWN.DISPLAYS);
  return { house, mine, answer: (path, ...rest) => (isMine(path) ? mine : house).answer(path, ...rest) };
}

// What the library holds beside the displays: lists by their id.
const LISTS = {
  'plex:rain': { title: 'Rain', type: 'collection', titles: ['r1', 'r2', 'r3'] },
  'plex:none': { title: 'None yet', type: 'collection', titles: [] },
  'plex:saga': { title: 'Saga', type: 'show', titles: ['s1', 's2'] },
};
const FILMS = Array.from({ length: 30 }, (_, i) => `f${i}`);
const readBy = {
  titles: ({ ids }) => ids.map((id) => id.slice(5)), list: ({ id }) => LISTS[id]?.titles ?? [], newest: ({ ids }) => ids.flatMap((id) => LISTS[id].titles.slice(-1)),
  films: ({ newest, ratings }) => (ratings?.includes('R') ? [] : FILMS.slice(0, newest ?? 30)),
};
/** A line as the settings of a display say it. */
function told(line) {
  const ids = readBy[line.type](line);
  const lists = line.type === 'list' || line.type === 'newest' ? [line.id ?? line.ids].flat().map((id) => ({ title: LISTS[id]?.title ?? null, type: LISTS[id]?.type ?? null })) : [];
  return { line, lists, count: ids.length, titles: ids.map((id) => title(id)) };
}

export function arrangeServer(state = invented(), { TABS, DISPLAYS, id: own } = HOUSE) {
  const made = `${own}made`;
  let n = 1;
  // As on the server: the same arrangement has the same mark, so what an undo brings back can be undone further.
  const marks = new Map([[state, 'r1']]);
  const past = new Map();
  const log = [];
  const fail = [];
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const revision = () => marks.get(state);
  const overview = () => copy({
    date: '2026-01-05', pending: false, revision: revision(), tabs: state.tabs,
    displays: state.displays.map(({ id, name, up, now, until, from, titles }) => ({ id, name, up, now, until, from, total: titles.length, titles: titles.slice(0, 3) })),
  });
  const settings = (id, take = 60) => {
    const { titles, ...display } = state.displays.find((each) => each.id === id);
    return copy({ date: '2026-01-05', pending: false, revision: revision(), ...display, tabs: state.tabs.filter((tab) => tab.displays.includes(id)).map((tab) => tab.id), total: titles.length, titles: titles.slice(0, take) });
  };
  const change = (next) => { const was = state; n += 1; state = next; marks.set(state, `r${n}`); past.set(revision(), was); };
  const put = (sent) => ({ ...state, tabs: sent.map((tab) => ({ hidden: false, displays: [], ...when, ...state.tabs.find(({ id }) => id === tab.id), id: tab.id ?? `${own}made-${n}`, ...(own && !tab.id && { mine: true }), ...tab })) });
  const display = (id, { revision: _, take, tabs, leaveOut, lines, ...sent }) => {
    const was = state.displays.find((each) => each.id === id);
    const held = (line) => was.lines.find((each) => JSON.stringify(each.line) === JSON.stringify(line));
    const now = lines?.map((line) => { const { titles: _titles, ...said } = held(line) ?? told(line); return said; }) ?? was.lines;
    const brought = (lines ?? []).filter((line) => !held(line)).flatMap((line) => told(line).titles);
    const mine = [...was.titles, ...was.leaveOut];
    const come = [...brought, ...(sent.pins ?? []).map((pin) => title(pin.slice(5)))];
    const known = come.reduce((all, each) => (all.some((one) => one.id === each.id) ? all : [...all, each]), mine);
    const out = leaveOut ? leaveOut.map((each) => known.find((held) => held.id === each)) : was.leaveOut;
    const pins = sent.pins ?? was.pins;
    const all = known.filter((held) => !out.includes(held));
    const titles = [...pins.map((pin) => all.find((held) => held.id === pin)), ...all.filter((held) => !pins.includes(held.id))];
    return { ...state, displays: state.displays.map((each) => (each.id === id ? { ...was, ...sent, leaveOut: out, titles, lines: now } : each)) };
  };

  async function answer(address, data = {}, method = 'GET') {
    const [path, query = ''] = address.split('#')[0].split('?');
    if (method !== 'GET') log.push([method, path.replace('api/v1/media/', ''), copy(data)]);
    if (method !== 'GET' && fail.length) { const error = fail.shift(); if (error) throw error; }
    if (path === 'api/v1/media/display-lines') return { lines: JSON.parse(new URLSearchParams(query).get('lines')).map(told).map((one) => ({ ...one, titles: one.titles.slice(0, 3) })) };
    if (path === 'api/v1/media/film-libraries') return { libraries: [{ library: 1, name: 'Films', ratings: ['G', 'PG', 'R'] }, { library: 2, name: 'Clips', ratings: [] }] };
    const asked = new URLSearchParams(query).get('title');
    if (path === TABS && asked) return { ...overview(), displays: overview().displays.map((each) => ({ ...each, holds: state.displays.find(({ id }) => id === each.id).titles.some(({ id }) => id === asked) })) };
    const from = data.revision ?? new URLSearchParams(query).get('revision');
    if (path === `${TABS}/undo`) {
      if (!past.has(from)) throw refused(404, { code: 'NOTHING_TO_UNDO', error: 'There is nothing to undo any more' });
      if (from !== revision()) throw refused(409, { code: 'ARRANGEMENT_CHANGED', error: 'Somebody else changed this in the meantime', revision: revision(), changed: server.changed });
      state = past.get(from);
      past.delete(from);
      return overview();
    }
    if (method !== 'GET' && from !== revision()) throw refused(409, { code: 'ARRANGEMENT_CHANGED', error: 'Somebody else changed this in the meantime', revision: revision(), changed: server.changed });
    if (path === TABS) { if (method === 'PUT') change(put(data.tabs)); return overview(); }
    if (path === DISPLAYS && method === 'POST') {
      change({
        tabs: state.tabs.map((tab) => (data.tabs.includes(tab.id) ? { ...tab, displays: [...tab.displays, made] } : tab)),
        displays: [...state.displays, { id: made, name: data.name, note: null, ...when, turn: 'never', rows: 1, lines: [], pins: data.pins ?? [], leaveOut: [], titles: (data.pins ?? []).map((pin) => title(pin.slice(5))) }],
      });
      return settings(made);
    }
    const id = path.slice(DISPLAYS.length + 1).replace('/settings', '');
    if (method === 'DELETE') { change({ tabs: state.tabs.map((tab) => ({ ...tab, displays: tab.displays.filter((each) => each !== id) })), displays: state.displays.filter((each) => each.id !== id) }); return overview(); }
    if (!state.displays.some((each) => each.id === id)) throw refused(404, { code: 'DISPLAY_NOT_FOUND' });
    if (method === 'PUT') { change(display(id, data)); return { ...settings(id, data.take), empty: [] }; }
    const said = settings(id, Number(new URLSearchParams(query).get('take')) || 60);
    const has = JSON.parse(new URLSearchParams(query).get('has') ?? 'null');
    return { ...said, ...(has && { has: Object.fromEntries(has.map((each) => [each, state.displays.find((one) => one.id === id).titles.some((held) => held.id === each)])) }) };
  }
  const server = {
    answer, log, fail, changed: null,
    /** What somebody else does. */
    elsewhere: (edit, changed) => { change(edit(copy(state))); server.changed = changed; },
    tabs: () => state.tabs, displays: () => state.displays,
  };
  return server;
}
