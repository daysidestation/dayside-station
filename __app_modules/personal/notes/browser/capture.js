import { IconNote } from '@tabler/icons-react';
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

/** A note in the signed-in person's Inbox. Its first line is its title. */
export default {
  label: 'Note',
  icon: IconNote,
  title: 'Note',
  placeholder: 'What do you want to keep?',
  saved: 'Saved to your notes.',
  // Notes has no id for one attempt, so a repeat could be a second note.
  unconfirmed: 'Not confirmed as saved. Check Notes before you try again.',
  async save(text) {
    const { id, refusal } = await inbox();
    if (refusal) return refusal;
    const title = Array.from(text.split(/[\r\n]+/).map(line => line.trim()).find(Boolean)).slice(0, 120).join('');
    const response = await post('', { title, body: text, notebookId: id });
    if (!response.ok) throw failed(response);
    return null;
  },
};
