import { features } from './features.js';
import { commandsOf, defaultCommand, describe } from './commands.js';
import { menuChoice, menusOf, offered, places } from './menus.js';
import { stationOrigin } from './station.js';

const saved = await chrome.storage.local.get(['station', 'defaultCommand', 'menu']);
const input = document.querySelector('input');
const status = document.querySelector('[role=status]');
input.value = saved.station || '';
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const station = stationOrigin(input.value.trim());
  if (!station) {
    status.textContent = 'Use an HTTPS address without a path, credentials, or query.';
    return;
  }
  await chrome.storage.local.set({ station });
  input.value = station;
  status.textContent = 'Saved.';
});

const commands = commandsOf(features);
const section = document.querySelector('#commands');
section.hidden = !commands.length;
for (const command of commands) {
  const row = document.createElement('li');
  const code = document.createElement('kbd');
  code.textContent = 'ds ' + command.code;
  row.append(code, describe({ command }));
  section.querySelector('ul').append(row);
}
const select = section.querySelector('select');
for (const { code, label } of commands.filter(c => c.available !== false)) select.append(new Option(label, code));
select.value = defaultCommand(commands, saved.defaultCommand)?.code ?? '';
select.addEventListener('change', () => chrome.storage.local.set({ defaultCommand: select.value }));

const menus = menusOf(features);
const choice = menuChoice(menus, saved.menu);
const menuSection = document.querySelector('#menus');
menuSection.hidden = !menus.size;
for (const place of places) {
  const ids = offered(menus, place.id);
  if (!ids.length) continue;
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = place.label;
  group.append(legend);
  for (const id of ids) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = id;
    box.checked = choice[place.id].includes(id);
    box.addEventListener('change', () => {
      choice[place.id] = [...group.querySelectorAll('input:checked')].map(input => input.value);
      chrome.storage.local.set({ menu: choice });
    });
    label.append(box, menus.get(id).label);
    group.append(label);
  }
  menuSection.append(group);
}

for (const feature of features.filter(f => f.settings)) {
  const root = document.createElement('section');
  document.querySelector('#features').append(root);
  await feature.settings(root, chrome);
}
