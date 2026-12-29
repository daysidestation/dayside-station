import { daysideApiResponse } from '@/lib/api.mjs';

const post = (path, data) => daysideApiResponse('/api/v1/notes' + path, { method: 'POST', data });
const failed = response => Object.assign(new Error('Note not saved'), { status: response.status });

/** The Inbox, made on first use. Null where the notes service files nothing in notebooks (409). */
async function inbox() {
  const response = await post('/notebooks', { title: 'Inbox' });
  if (response.status === 409) return { id: null };
  const body = await response.json().catch(() => ({}));
  // The service's own words: not set up, or another person's notes.
  if ([403, 503].includes(response.status) && body.error) return { refusal: body.error };
  if (!response.ok) throw failed(response);
  return { id: body.notebook.id };
}

/** Files one note in the Inbox. Answers why it was refused, or null. */
export async function keep({ title, body, sourceUrl }) {
  const { id, refusal } = await inbox();
  if (refusal) return refusal;
  const response = await post('', { title, body, notebookId: id, ...(sourceUrl && { sourceUrl }) });
  if (!response.ok) throw failed(response);
  return null;
}
