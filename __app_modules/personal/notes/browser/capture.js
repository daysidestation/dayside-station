import { IconNote } from '@tabler/icons-react';
import ArticleClip from './ArticleClip.jsx';
import PictureClip from './PictureClip.jsx';
import TextClip, { worthTidying } from './TextClip.jsx';
import { noteIdOf } from './deliver.js';
import { noteKey } from '../shared/noteKey.mjs';

/** A note in the signed-in person's Inbox, or a page in the notebook they choose. Its first line is its title (deliver.js, which delivers it). */
export default {
  label: 'Note',
  icon: IconNote,
  title: 'Note',
  placeholder: 'What do you want to keep?',
  saved: 'Saved to your notes.',
  app: { label: 'Open Notes', path: '/notes', saved: { label: 'Open note', path: attempt => `/notes/${noteKey(noteIdOf(attempt))}` } },
  // A page is kept as its article, or as a bookmark.
  Page: ArticleClip,
  Picture: PictureClip,
  // Words that were copied somewhere get a title and a layout. A short line is its own title.
  Text: { Clip: TextClip, takes: worthTidying },
};
