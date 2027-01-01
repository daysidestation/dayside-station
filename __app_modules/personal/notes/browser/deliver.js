import { daysideApiResponse } from '@/lib/api.mjs';
import { resourceSession } from '@/lib/resourceSession.js';
import { signPhoneIn } from '@/lib/phoneSignIn.js';

const post = (path, data) => daysideApiResponse('/api/v1/notes' + path, { method: 'POST', data });
const failed = response => Object.assign(new Error('Note not saved'), { status: response.status });

/** The Inbox, made on first use. Null where the notes service files nothing in notebooks (409). */
async function inbox() {
  const response = await post('/notebooks', { title: 'Inbox' });
  if (response.status === 409) return { id: null };
  const body = await response.json().catch(() => ({}));
  // The service's own words: not set up, or another person's notes.
  if (response.status === 403 && body.error) return { refusal: body.error };
  if (response.status === 503 && body.missing) return { refusal: body.error };
  if (!response.ok) throw failed(response);
  return { id: body.notebook.id };
}

/** The person's notebooks, `[{ id, title, parentId }]`. Null when they cannot be had now. */
export async function readNotebooks() {
  const session = resourceSession();
  const ask = () => daysideApiResponse('/api/v1/notes/notebooks');
  let response = await ask();
  if (response.status === 401 && await signPhoneIn() && session === resourceSession()) response = await ask();
  if ([401, 403].includes(response.status)) throw failed(response);
  return response.ok ? (await response.json()).notebooks ?? [] : null;
}

/** The ID a note gets from the attempt that sends it. */
export const noteIdOf = attempt => attempt.replaceAll('-', '').toLowerCase();

export const firstLine = text => Array.from(text.split(/[\r\n]+/).map(line => line.trim()).find(Boolean)).slice(0, 120).join('');

/**
 * Keeps a picture, `{ id, data }` with a data URL, for a note that names it. Why it was refused, or null. The same `id` again keeps it once.
 */
async function deliverPicture({ id, data }) {
  const response = await post('/pictures', { id, data: data.slice(data.indexOf(',') + 1) });
  if (response.status === 415) return 'Your station cannot keep this kind of picture.';
  if (!response.ok) throw failed(response);
  return null;
}

/** A headline the station reads in a picture that is not kept yet, a data URL. Null when it has none. */
export async function suggestTitle(data, signal) {
  const response = await daysideApiResponse('/api/v1/notes/pictures/title', { method: 'POST', data: { data: data.slice(data.indexOf(',') + 1) }, signal });
  return response.ok ? (await response.json()).title ?? null : null;
}

const TITLED_FROM = 6000;
const askTidy = async (data, signal) => {
  const response = await daysideApiResponse('/api/v1/notes/tidy', { method: 'POST', data, signal, reads: true });
  return response.ok ? response.json() : {};
};

/** A title the station finds for these words, or null. Their beginning is enough for it. */
export const askTitle = async (text, signal) => (await askTidy({ text: text.slice(0, TITLED_FROM), only: 'title' }, signal)).title ?? null;

/** The same words in Markdown, for lines that no rule here can place (layOut.js), or null. With `markdown`, they are Markdown already. */
export const askLayout = async (text, { markdown = false, signal } = {}) => (await askTidy({ text, markdown, only: 'layout' }, signal)).body ?? null;

/**
 * Files one note, in `notebookId` or else the Inbox: words, with the page they came from, or an article that already has its title.
 * A `picture` goes before the note whose body names it.
 * The same `id` is one note, so it can be sent again whenever the answer was not heard. Answers why it was
 * refused, or null. It draws nothing, so it also runs where there is no page.
 */
export async function deliverNote({ text, source, title = firstLine(text), body = text, sourceUrl = source, notebookId: chosen, picture }, id) {
  const session = resourceSession();
  const { id: notebookId, refusal } = chosen ? { id: chosen } : await inbox();
  if (session !== resourceSession()) return 'Sign-in changed. Check the note before saving.';
  if (refusal) return refusal;
  // First, so that no note ever names a picture that is not there.
  const unkept = picture && await deliverPicture(picture);
  if (session !== resourceSession()) return 'Sign-in changed. Check the note before saving.';
  if (unkept) return unkept;
  const response = await post('', { id: noteIdOf(id), title, body, notebookId, ...(sourceUrl && { sourceUrl }) });
  // 409: it arrived before, and the person has changed it since.
  if (!response.ok && response.status !== 409) throw failed(response);
  return null;
}
