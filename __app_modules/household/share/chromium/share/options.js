import { stationOrigin } from './destination.js';
const input = document.querySelector('input');
const status = document.querySelector('[role=status]');
input.value = (await chrome.storage.local.get('station')).station || '';
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const station = stationOrigin(input.value.trim());
  if (!station) {
    status.textContent = 'Use an HTTPS address without a path, credentials, or query.';
    return;
  }
  await chrome.storage.local.set({ station });
  input.value = station;
  status.textContent = 'Saved. Open a page and choose Share to Dayside.';
});
