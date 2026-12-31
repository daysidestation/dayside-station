/**
 * What the learner has open, as data the teacher's page draws again. Never a picture of the screen.
 *   { kind: 'screen', title }                              a place with no music on it
 *   { kind: 'page', title, score, from, to, at }           the bars of the page; `at` is the cursor, { bar, quarter }
 *   { kind: 'drill', title, score, from, to, cursor, ... } the bars being practised, and how the drill shows them
 *   { kind: 'video', title, contentId, playing, position, duration, rate }  a video of the station's, in seconds. The teacher's page plays its own copy
 * Bars count every bar of the file from 0. `score` names a document sent once, in parts, before the first view that needs it.
 */
const MAX_BAR = 9_999;
/** Well under what a data channel takes in one message. */
export const PART_CHARS = 12_000;
export const MAX_PARTS = 400;

const count = value => (Number.isInteger(value) && value >= 0 && value <= MAX_BAR ? value : null);
const seconds = value => (Number.isFinite(value) && value >= 0 && value < 1e6 ? value : null);
const contentName = value => (typeof value === 'string' && /^[a-z0-9_-]+:[^\s]{1,300}$/i.test(value) ? value : null);
const text = value => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : null);
const hands = value => (Array.isArray(value) ? value.filter(part => typeof part === 'string').map(part => part.slice(0, 16)).slice(0, 8) : null);

/** A view this version can draw, or null when nothing can be said. */
export function readView(raw) {
  const title = text(raw?.title);
  const about = { title, label: text(raw?.label), next: text(raw?.next) };
  if (raw?.kind === 'screen') return title ? { kind: 'screen', ...about } : null;
  if (raw?.kind === 'video') {
    const contentId = contentName(raw.contentId);
    if (!contentId) return title ? { kind: 'screen', ...about } : null;
    return { kind: 'video', ...about, contentId, playing: raw.playing === true, position: seconds(raw.position) ?? 0, duration: seconds(raw.duration) ?? 0,
      rate: raw.rate >= 0.25 && raw.rate <= 4 ? raw.rate : 1 };
  }
  if (raw?.kind !== 'page' && raw?.kind !== 'drill') return null;
  const from = count(raw.from), to = count(raw.to), score = text(raw.score);
  if (from === null || to === null || to < from || !score) return title ? { kind: 'screen', ...about } : null;
  const place = { kind: raw.kind, ...about, score, from, to };
  if (raw.kind === 'page') {
    const bar = count(raw.at?.bar), quarter = raw.at?.quarter;
    return { ...place, at: bar !== null && Number.isFinite(quarter) && quarter >= 0 ? { bar, quarter } : null };
  }
  const wrong = count(raw.wrong);
  return { ...place, cursor: count(raw.cursor) ?? 0, showCursor: raw.showCursor === true, wrong: wrong !== null && wrong <= 127 ? wrong : null,
    hands: hands(raw.hands), leadIn: count(raw.leadIn) ?? 0, hidden: raw.hidden === true, whole: raw.whole === true };
}

/** What the teacher asks of the learner's video, or null. It names the video, so a late request never moves another one. */
export function readVideoRequest(raw) {
  const contentId = contentName(raw?.contentId), to = seconds(raw?.to);
  if (!contentId) return null;
  if (raw.do === 'play' || raw.do === 'pause') return { type: 'video', do: raw.do, contentId };
  return raw.do === 'seek' && to !== null ? { type: 'video', do: 'seek', contentId, to } : null;
}

export function readScorePart({ id, part, parts, text: body }) {
  const name = text(id);
  return name && Number.isInteger(parts) && parts > 0 && parts <= MAX_PARTS && Number.isInteger(part) && part >= 0 && part < parts
    && typeof body === 'string' && body.length <= PART_CHARS ? { type: 'score', id: name, part, parts, text: body } : null;
}

/** A document as the messages that carry it, or null when it is too long to send. */
export function scoreParts(id, document) {
  const parts = Math.ceil(document.length / PART_CHARS);
  if (!parts || parts > MAX_PARTS) return null;
  return Array.from({ length: parts }, (_, part) => ({ type: 'score', id, part, parts, text: document.slice(part * PART_CHARS, (part + 1) * PART_CHARS) }));
}

/** Puts one document at a time together. Answers `{ id, document }` when its last part is in. */
export function createScoreReader() {
  let open = null;
  return part => {
    if (open?.id !== part.id || open.parts !== part.parts || part.part === 0) open = { id: part.id, parts: part.parts, texts: new Map() };
    open.texts.set(part.part, part.text);
    if (open.texts.size < open.parts) return null;
    const document = Array.from({ length: open.parts }, (_, index) => open.texts.get(index)).join('');
    open = null;
    return { id: part.id, document };
  };
}
