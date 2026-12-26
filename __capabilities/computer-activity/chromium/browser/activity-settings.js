import { readStates, sources, turnOff, turnOn } from './activity-sources.js';

const labels = {
  unavailable: 'Not available yet', off: 'Turn on', 'needs-permission': 'Allow access', running: 'Turn off',
};

function row({ source, state }, browser, render) {
  const item = document.createElement('li');
  item.dataset.source = source.id;
  item.dataset.state = state;
  const text = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = source.label;
  const records = document.createElement('p');
  records.textContent = source.records;
  text.append(title, records);
  const button = document.createElement('button');
  button.textContent = labels[state];
  button.disabled = state === 'unavailable';
  button.addEventListener('click', async () => {
    await (state === 'running' ? turnOff : turnOn)(browser, source);
    await render();
  });
  item.append(text, button);
  return item;
}

/** With no source built yet there is nothing to turn on, so the plan folds to one line. */
function planned(root, list) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Activity log: nothing is collected yet';
  const items = document.createElement('dl');
  for (const source of list) {
    const name = document.createElement('dt');
    name.textContent = source.label;
    const records = document.createElement('dd');
    records.textContent = source.records;
    items.append(name, records);
  }
  details.append(summary, items);
  root.append(details);
}

export async function settings(root, browser) {
  if (!sources.some(source => source.available)) return planned(root, sources);
  const title = document.createElement('h2');
  title.textContent = 'Activity log';
  const about = document.createElement('p');
  about.textContent = 'Where your time goes in this browser. Private windows and page contents are never included.';
  const list = document.createElement('ul');
  const render = async () => list.replaceChildren(...(await readStates(browser)).map(state => row(state, browser, render)));
  root.append(title, about, list);
  await render();
}
