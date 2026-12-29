import { IconNote } from '@tabler/icons-react';
import ArticleClip from './ArticleClip.jsx';
import { keep } from './inbox.js';

/** A note in the signed-in person's Inbox. Its first line is its title. */
export default {
  label: 'Note',
  icon: IconNote,
  title: 'Note',
  placeholder: 'What do you want to keep?',
  saved: 'Saved to your notes.',
  // Notes has no id for one attempt, so a repeat could be a second note.
  unconfirmed: 'Not confirmed as saved. Check Notes before you try again.',
  // A page is kept as its article, not as its address.
  Page: ArticleClip,
  async save(text, _id, { source = null } = {}) {
    const title = Array.from(text.split(/[\r\n]+/).map(line => line.trim()).find(Boolean)).slice(0, 120).join('');
    return keep({ title, body: text, sourceUrl: source });
  },
};
