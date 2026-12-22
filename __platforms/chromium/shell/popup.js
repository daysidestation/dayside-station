import { features } from './features.js';
import { commandsOf, defaultCommand, describe, parse, runCommand } from './commands.js';
import { stationContext } from './station.js';

const context = stationContext(chrome);
const commands = commandsOf(features);
const { defaultCommand: code } = await chrome.storage.local.get('defaultCommand');
const form = document.querySelector('form');
const input = document.querySelector('input');
const status = document.querySelector('[role=status]');
const nav = document.querySelector('nav');

function button(label, run) {
  const element = document.createElement('button');
  element.textContent = label;
  element.addEventListener('click', run);
  nav.append(element);
}
const show = () => { status.textContent = input.value.trim() ? describe(parse(input.value, commands, code)) : ''; };

if (commands.length) {
  form.hidden = false;
  input.placeholder = defaultCommand(commands, code)?.label ?? 'Capture';
  input.value = decodeURIComponent(location.hash.slice(1));
  input.addEventListener('input', show);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (await runCommand(parse(input.value, commands, code), context)) window.close();
    else show();
  });
  show();
}
for (const action of features.flatMap(f => f.actions ?? [])) button(action.label, async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await action.run({ title: tab.title, url: tab.url }, context);
  window.close();
});
button('Settings', () => chrome.runtime.openOptionsPage());
