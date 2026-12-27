import { rescueGesture } from './rescueGesture.js';

/**
 * Listens for the rescue gesture on digit 4 and calls `reload` when it is made.
 *
 * It listens in the capture phase: NumpadAdapter stops a mapped key from going
 * further, and must not be able to disarm this.
 *
 * With no working input adapter one press reloads, unless the page itself used
 * the key. A document reader does: 4 on a number pad is its previous page. That
 * is only known once every other listener has had the key, so it is asked after.
 *
 * @param {{ inputHealthy: () => boolean, standsDown?: () => boolean, reload: (inputHealthy: boolean) => void }} options
 * @returns {() => void} Stops listening
 */
export function listenForRescue({ inputHealthy, standsDown = () => false, reload }) {
  let presses = [];
  const waiting = new Set();
  const onKey = (event) => {
    const key = event.key || event.code?.replace(/^(Digit|Numpad)/, '');
    if (key !== '4' || standsDown()) return;
    const healthy = inputHealthy();
    const verdict = rescueGesture({ presses, now: Date.now(), inputHealthy: healthy, repeat: event.repeat });
    presses = verdict.presses;
    if (!verdict.reload) return;
    if (healthy) { reload(healthy); return; }
    const timer = setTimeout(() => {
      waiting.delete(timer);
      if (!event.defaultPrevented) reload(healthy);
    }, 0);
    waiting.add(timer);
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    waiting.forEach(clearTimeout);
  };
}
