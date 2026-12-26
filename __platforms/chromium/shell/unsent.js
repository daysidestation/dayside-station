// Opened when typed text went nowhere, such as before a station is saved. It keeps the text.
import { features } from './features.js';
import { stationContext } from './station.js';

const context = stationContext(chrome);
const typed = features.find(f => f.typed)?.typed;
const form = document.querySelector('form');
const input = document.querySelector('input');
input.value = decodeURIComponent(location.hash.slice(1));
form.hidden = !typed;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const text = input.value.trim();
  if (text && await typed(text, context) !== false) window.close();
  else document.querySelector('[role=status]').textContent = text ? 'Not sent. It may be too long.' : 'Type something first.';
});
