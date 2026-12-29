import { features } from './features.js';
import { menuChoice, menusOf, offered, places } from './menus.js';
import { stationAccess, stationOrigin } from './station.js';

const saved = await chrome.storage.local.get(['station', 'menu', 'surface']);
const input = document.querySelector('#station');
const save = document.querySelector('form button');
const status = document.querySelector('[role=status]');
let station = saved.station || '';
input.value = station;
const help = document.querySelector('#help');
// Save is there only while there is something to save, and the help only until there is a station.
const offerSave = () => {
  save.hidden = Boolean(station) && input.value.trim() === station;
  help.hidden = Boolean(station);
};
input.addEventListener('input', () => { status.textContent = ''; offerSave(); });
window.addEventListener('beforeunload', event => { if (input.value.trim() !== station) event.preventDefault(); });
offerSave();
const { version, version_name: named } = chrome.runtime.getManifest();
document.querySelector('#version').textContent = 'Version ' + (named ?? version);
/** The station in what was typed or pasted: a bare name, or any page's address. */
function typedStation(text) {
  try {
    const { origin, hostname } = new URL(/^[a-z][a-z+.-]*:\/\//i.test(text) ? text : 'https://' + text);
    return /^[a-z0-9.-]+$/i.test(hostname) ? stationOrigin(origin) : null;
  } catch { return null; }
}
/** Whether anything answers there. What it says cannot be read without asking for access to every site. */
const answers = origin => fetch(origin, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(5000) })
  .then(() => true, () => false);
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = input.value.trim();
  const origin = typedStation(text);
  if (!origin) {
    status.textContent = text ? 'That is not a secure web address. It should look like https://dayside.example.org' : 'Type your station’s address first.';
    input.focus();
    return;
  }
  try { await chrome.storage.local.set({ station: origin }); } catch {
    status.textContent = 'Not saved. Chrome could not store it, so try again.';
    return;
  }
  station = input.value = origin;
  offerSave();
  await showSurface();
  status.textContent = 'Saved. Checking that it answers…';
  const found = await answers(origin);
  if (station === origin && input.value === origin)
    status.textContent = found ? 'Saved.' : 'Saved, but nothing answered there. Check the spelling and that you are online.';
});

const popout = document.querySelector('#popout');
const under = popout.querySelector('input');
/** Ticked means Chrome allows it for this station and the person has not chosen the window. */
async function showSurface() {
  popout.hidden = !station;
  under.checked = Boolean(station) && saved.surface !== 'window' && await chrome.permissions.contains(stationAccess(station));
}
under.addEventListener('change', async () => {
  // Asked first: Chrome only asks while the press is fresh.
  const allowed = under.checked && await chrome.permissions.request(stationAccess(station)).catch(() => false);
  saved.surface = allowed ? 'popout' : 'window';
  await chrome.storage.local.set({ surface: saved.surface });
  await showSurface();
});
await showSurface();

document.querySelector('#typed').hidden = !features.some(f => f.typed);

const menus = menusOf(features);
const choice = menuChoice(menus, saved.menu);
const menuSection = document.querySelector('#menus');
menuSection.hidden = !menus.size;
for (const place of places) {
  const ids = offered(menus, place.id);
  if (!ids.length) continue;
  const group = document.createElement('div');
  group.className = 'row';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', place.label);
  const name = document.createElement('span');
  name.textContent = place.label;
  const options = document.createElement('div');
  group.append(name, options);
  for (const id of ids) {
    const label = document.createElement('label');
    label.className = 'option';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = id;
    box.checked = choice[place.id].includes(id);
    box.addEventListener('change', async () => {
      const problem = menuSection.querySelector('[role=alert]');
      problem.textContent = '';
      choice[place.id] = [...group.querySelectorAll('input:checked')].map(ticked => ticked.value);
      try { await chrome.storage.local.set({ menu: choice }); } catch {
        box.checked = !box.checked;
        choice[place.id] = [...group.querySelectorAll('input:checked')].map(ticked => ticked.value);
        problem.textContent = 'Not changed. Chrome could not store it, so try again.';
      }
    });
    label.append(box, menus.get(id).label);
    options.append(label);
  }
  menuSection.append(group);
}

for (const feature of features.filter(f => f.settings)) {
  const root = document.createElement('section');
  document.querySelector('#features').append(root);
  await feature.settings(root, chrome);
}
