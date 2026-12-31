import { features } from './features.js';
import { pairingSettings } from './pairing.js';
import { menuChoice, menusOf, offered, places } from './menus.js';
import { savedStation, stationAccess, stationOrigin } from './station.js';

await savedStation(chrome);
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
/** Something was asked of Dispatch before it had a station, and opened this page instead. */
const explain = async () => {
  if (station || !(await chrome.storage.session.get('wanted')).wanted) return;
  await chrome.storage.session.remove('wanted');
  status.textContent = 'Dispatch needs your station’s address for that. Save it here, then do it again.';
  input.focus();
};
chrome.storage.session.onChanged.addListener(changes => { if (changes.wanted?.newValue) explain(); });
await explain();
const { version, version_name: named } = chrome.runtime.getManifest();
document.querySelector('#version').textContent = 'Version ' + (named ?? version);
/** The station in what was typed or pasted: a bare name, or any page's address. */
function typedStation(text) {
  try {
    const { origin, hostname } = new URL(/^[a-z][a-z+.-]*:\/\//i.test(text) ? text : 'https://' + text);
    return /^[a-z0-9.-]+$/i.test(hostname) ? stationOrigin(origin) : null;
  } catch { return null; }
}
/** Whether a station answers there, and where it forwards to when it has moved. */
const answers = origin => fetch(origin + '/api/v1/auth/context', { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(5000) })
  .then(({ ok, type }) => (ok ? 'ok' : type === 'opaqueredirect' ? 'moved' : 'no'), () => 'no');
const said = { ok: 'Saved.', no: 'Saved, but no station answered there. Check the spelling and that you are online.',
  moved: 'That address forwards to another one. Open your station in a tab and copy the address it ends at.' };
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = input.value.trim();
  const origin = typedStation(text);
  if (!origin) {
    status.textContent = text ? 'That is not a secure web address. It should look like https://dayside.example.org' : 'Type your station’s address first.';
    input.focus();
    return;
  }
  // Asked first: Chrome only asks while the press is fresh.
  const allowed = await chrome.permissions.request(stationAccess(origin)).catch(() => false);
  const before = station;
  try { await chrome.storage.local.set({ station: origin }); } catch {
    status.textContent = 'Not saved. Chrome could not store it, so try again.';
    return;
  }
  station = input.value = origin;
  offerSave();
  if (before && before !== origin) {
    // Everything here talks to one address from its start to its end, so another one starts it afresh.
    // Kept for good until then: Chrome empties the session's storage at a restart.
    await chrome.storage.local.set({ openSettings: true });
    chrome.runtime.reload();
    return;
  }
  if (!allowed) { status.textContent = 'Saved, but Chrome was not allowed to reach it. Save it again, or allow it when Dispatch asks.'; return; }
  status.textContent = 'Saved. Checking that it answers…';
  await showPairing();
  const found = await answers(origin);
  if (station === origin && input.value === origin) status.textContent = said[found];
  chrome.runtime.sendMessage({ dispatch: 'begin' }).catch(() => {});
});

const popout = document.querySelector('#popout');
const under = popout.querySelector('input');
under.checked = saved.surface !== 'window';
under.addEventListener('change', () => chrome.storage.local.set({ surface: under.checked ? 'popout' : 'window' }));

let shown = false;
async function showPairing() {
  if (shown || !station || !await chrome.permissions.contains(stationAccess(station))) return;
  shown = true;
  const root = document.querySelector('#pairing');
  root.hidden = false;
  await pairingSettings(root, { station, memory: chrome.storage.session, kept: chrome.storage.local,
    changed: () => chrome.runtime.sendMessage({ dispatch: 'paired' }) });
}
showPairing().catch(console.error);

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
