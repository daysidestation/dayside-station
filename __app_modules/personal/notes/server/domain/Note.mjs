/**
 * A note as Dayside understands it, whichever service keeps it.
 *
 * An ID is opaque: a service may use numbers, hashes or words, written as 1 to
 * 128 letters, digits, underscores or hyphens (`isNoteId`).
 * A notebook is optional, because some services file notes by label alone.
 * Times are milliseconds since 1970.
 */
export class NoteNotFound extends Error {
  constructor() { super('Note not found'); this.name = 'NoteNotFound'; this.code = 'note_not_found'; }
}

export class InvalidNote extends Error {
  constructor(message) { super(message); this.name = 'InvalidNote'; this.code = 'invalid_note'; }
}

export class NoteIdTaken extends Error {
  constructor() { super('Another of your notes has this ID'); this.name = 'NoteIdTaken'; this.code = 'note_id_taken'; }
}

export class NotebooksUnavailable extends Error {
  constructor() { super('These notes have no notebooks'); this.name = 'NotebooksUnavailable'; this.code = 'notebooks_unavailable'; }
}

export class PageUnreadable extends Error {
  constructor() { super('That page could not be opened'); this.name = 'PageUnreadable'; this.code = 'page_unreadable'; }
}

export class InvalidPicture extends Error {
  constructor() { super('This is not a picture that Notes can keep'); this.name = 'InvalidPicture'; this.code = 'invalid_picture'; }
}

export class PictureNotFound extends Error {
  constructor() { super('Picture not found'); this.name = 'PictureNotFound'; this.code = 'picture_not_found'; }
}

export const MAX_PICTURE_BYTES = 12 * 1024 * 1024;

const starts = (data, text, at = 0) => data.subarray(at, at + text.length).toString('latin1') === text;

/**
 * What kind of picture these bytes are, or null. Only these four are kept: every browser shows them and none can carry
 * a script. A note shows one as `![words](:/<id>)`.
 */
export function pictureType(data) {
  if (!Buffer.isBuffer(data)) return null;
  if (starts(data, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts(data, '\xff\xd8\xff')) return 'image/jpeg';
  if (starts(data, 'GIF87a') || starts(data, 'GIF89a')) return 'image/gif';
  return starts(data, 'RIFF') && starts(data, 'WEBP', 8) ? 'image/webp' : null;
}

/** The web address a note came from, or null when it is not one. */
export function webAddress(value) {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) return null;
  const { protocol, username, password, href } = new URL(value);
  return /^https?:$/.test(protocol) && !username && !password ? href : null;
}

const ID = /^[A-Za-z0-9_-]{1,128}$/;
export const isNoteId = (value) => typeof value === 'string' && ID.test(value);

/** An ID a sender may choose for a new note. Every store takes this form. */
export const isNewNoteId = (value) => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

const text = (value) => (typeof value === 'string' ? value : '');
const idOrNull = (value) => (value === undefined || value === null || value === '' ? null : String(value));
const time = (value) => (Number.isFinite(value) ? value : null);

/** A note without its text, as shown in a list. */
export function toNoteSummary({ id, title, notebookId, labels, createdAt, updatedAt }) {
  return Object.freeze({
    id: String(id),
    title: text(title),
    notebookId: idOrNull(notebookId),
    labels: Object.freeze(Array.isArray(labels) ? labels.map(String) : []),
    createdAt: time(createdAt),
    updatedAt: time(updatedAt),
  });
}

/** A whole note. The body is Markdown. */
export function toNote(props) {
  return Object.freeze({
    ...toNoteSummary(props),
    body: text(props.body),
    sourceUrl: text(props.sourceUrl) || null,
  });
}

export function toNotebook({ id, title, parentId }) {
  return Object.freeze({ id: String(id), title: text(title), parentId: idOrNull(parentId) });
}

/** Newest change first; ties by ID so the order is stable. */
export const newestFirst = (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id);
