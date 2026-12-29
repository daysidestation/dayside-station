// The page a link was shared from, when Dayside Dispatch shows this one over it (popup.js in the extension).
// Anywhere else, or with a Dispatch that does not answer, there is no such page and nothing waits for it.
// A busy computer can take a good part of a second to answer; the tap already shows "Sending…" meanwhile.
const ANSWER_MS = 2000;
const framed = () => window.parent !== window;

/** How far that page has played `url`: `{ seconds, length }`, or null. */
export function pagePosition(url) {
  if (!framed()) return Promise.resolve(null);
  return new Promise(done => {
    const finish = position => { clearTimeout(timer); window.removeEventListener('message', hear); done(position); };
    const hear = ({ source, data }) => { if (source === window.parent && data?.dayside === 'at' && data.about === url) finish(data.position ?? null); };
    const timer = setTimeout(finish, ANSWER_MS, null);
    window.addEventListener('message', hear);
    window.parent.postMessage({ dayside: 'where', about: url }, '*');
  });
}

/** A screen has it, so that page can stop playing it. */
export const pagePlaysOn = url => { if (framed()) window.parent.postMessage({ dayside: 'playing', about: url }, '*'); };

const HARDLY_BEGUN = 5, ALL_BUT_OVER = 10;

/**
 * Where a screen should take over, in whole seconds, or null for the beginning. The page may be showing an
 * advertisement or another clip: a length that is not the one the station knows says so.
 */
export function takeOverAt(position, knownLength) {
  const { seconds, length } = position ?? {};
  if (!(seconds >= HARDLY_BEGUN) || !(length - seconds > ALL_BUT_OVER)) return null;
  if (knownLength > 0 && Math.abs(length - knownLength) > Math.max(3, knownLength * .02)) return null;
  return Math.floor(seconds);
}
