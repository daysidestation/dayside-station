import { IconNote } from '@tabler/icons-react';
import ArticleClip from './ArticleClip.jsx';
import PictureClip from './PictureClip.jsx';

/** A note in the signed-in person's Inbox, or a page in the notebook they choose. Its first line is its title (deliver.js, which delivers it). */
export default {
  label: 'Note',
  icon: IconNote,
  title: 'Note',
  placeholder: 'What do you want to keep?',
  saved: 'Saved to your notes.',
  app: { label: 'Open Notes', path: '/notes' },
  // A page is kept as its article, or as a bookmark.
  Page: ArticleClip,
  Picture: PictureClip,
};
