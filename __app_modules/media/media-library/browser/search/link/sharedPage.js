// What Dayside Dispatch can do for the share page when the page is built into it (frontend/src/dispatch/app.jsx): read
// the browser tab a link came from, and keep what cannot be sent yet. On the station's own page there is no host, every
// question is answered with null, and nothing waits.
//   carried  what came along with the entry, such as a picture taken from the page
//   position(url) -> { seconds, length } | null    html(url) -> string | null    playing(url)    settings(url)
//   keepPlay({ url, target, name, options }) -> what to tell the person, or null when it could not be kept
let host = null;
export const hostPage = given => { host = given; };
export const inDispatch = () => Boolean(host);

// A busy computer can take a good part of a second to answer; the tap already shows "Sending…" meanwhile.
const ANSWER_MS = 2000;
// A whole page takes longer to hand over than one number.
const READ_MS = 8000;
const ask = async (name, url, patience) => {
  if (!host) return null;
  let timer;
  const late = new Promise(done => { timer = setTimeout(done, patience, null); });
  return Promise.race([Promise.resolve(host[name](url)).catch(() => null), late]).finally(() => clearTimeout(timer));
};

/** How far that page has played `url`: `{ seconds, length }`, or null. */
export const pagePosition = url => ask('position', url, ANSWER_MS);

/** The page at `url` as the person sees it, in HTML, or null. */
export const pageHtml = async url => (await ask('html', url, READ_MS)) || null;

/** What came along with this share and does not fit in an address, or null. */
export const carriedAlong = () => host?.carried ?? null;

/** A screen has it, so that page can stop playing it. */
export const pagePlaysOn = url => { host?.playing(url); };

/** Opens Dispatch's Settings about this address. */
export const pageSettings = url => { host?.settings(url); };

/** Keeps a play the station did not answer. What to tell the person, or null. */
export const keepPlay = async play => (host ? host.keepPlay(play) : null);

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
