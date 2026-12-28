// Opened when typed text went nowhere: there is no station yet, or the text is too long. It keeps the text.
import { features } from './features.js';
import { stationContext, stationOrigin } from './station.js';

const context = stationContext(chrome);
const typed = features.find(f => f.typed)?.typed;
const form = document.querySelector('form');
const input = document.querySelector('input');
input.value = decodeURIComponent(location.hash.slice(1));
const why = document.querySelector('#why');
const send = document.querySelector('#send');
const settings = document.querySelector('#settings');
/** Without a station there is one thing to do. The text waits here, and can be sent as soon as there is one. */
async function draw() {
  const ready = Boolean(stationOrigin((await chrome.storage.local.get('station')).station));
  form.hidden = !typed;
  send.hidden = !ready;
  settings.hidden = ready;
  why.hidden = false;
  why.textContent = !ready ? 'Not sent yet. Dispatch needs your station’s address first. This page keeps your text.'
    : typed ? 'Not sent yet. Check your text, then send it.' : 'Not sent. This build takes no typed text.';
  if (ready) input.focus();
}
settings.addEventListener('click', () => chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.station) draw(); });
await draw();
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (send.hidden) return;
  const text = input.value.trim();
  if (text && await typed(text, context) !== false) window.close();
  else why.textContent = text ? 'Not sent. It is too long to send this way.' : 'Type something first.';
});
