/**
 * What this browser could report. `available: false` is a placeholder: it is
 * listed with the access it will need, and cannot be turned on.
 * `optional_permissions` in index.json must be the union of `permissions` here.
 */
export const sources = [
  {
    id: 'page-time', label: 'Time on each site', available: false, permissions: ['tabs', 'idle'],
    records: 'The site and page title in front, for how long, leaving out time away.',
  },
  {
    id: 'visits', label: 'Pages visited', available: false, permissions: ['history'],
    records: 'The site, page title and time of each visit. Full addresses stay on this computer.',
  },
  {
    id: 'searches', label: 'Searches', available: false, permissions: ['history'],
    records: 'Searches you submitted. What you type before pressing Enter cannot be seen.',
  },
];

/** A source runs only when the person turned it on and the browser allows it. */
export function sourceState(source, on, allowed) {
  if (!source.available) return 'unavailable';
  if (!on) return 'off';
  return allowed ? 'running' : 'needs-permission';
}

const allows = (browser, source) => browser.permissions.contains({ permissions: source.permissions });
const readOn = async browser => (await browser.storage.local.get('on')).on ?? [];

export async function readStates(browser, list = sources) {
  const on = await readOn(browser);
  return Promise.all(list.map(async source => ({
    source, state: sourceState(source, on.includes(source.id), source.available && await allows(browser, source)),
  })));
}

/** Call straight from a click: the browser only shows its prompt then. */
export async function turnOn(browser, source, list = sources) {
  if (!source.available) throw new Error('Source not available: ' + source.id);
  const allowed = await browser.permissions.request({ permissions: source.permissions });
  if (allowed) await browser.storage.local.set({ on: [...new Set([...await readOn(browser), source.id])] });
  return (await readStates(browser, list)).find(row => row.source === source).state;
}

/** Turning a source off also gives back any access no other running source needs. */
export async function turnOff(browser, source, list = sources) {
  const on = (await readOn(browser)).filter(id => id !== source.id);
  await browser.storage.local.set({ on });
  const needed = new Set(list.filter(s => on.includes(s.id)).flatMap(s => s.permissions));
  const permissions = source.permissions.filter(p => !needed.has(p));
  if (permissions.length) await browser.permissions.remove({ permissions });
}
