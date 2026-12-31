import { IconBook2, IconMovie } from '@tabler/icons-react';
import { lazy } from 'react';
import { beginning, readWatchPlace } from './visit/watchPlace.mjs';

const View = lazy(() => import('./visit/SharedBook.jsx').then(module => ({ default: module.SharedBook })));
const Picker = lazy(() => import('./visit/BookPicker.jsx').then(module => ({ default: module.BookPicker })));

/** Reading a comic or picture book together: a stage provider, in the shape Calling's `portable/providers.mjs` describes. */
export const readTogether = Object.freeze({
  label: 'Read together', about: 'A comic or picture book from the Library', icon: IconBook2, Picker, View, ownsArrows: true,
  words: { name: 'Book', start: 'Read', give: 'Let them turn pages', take: 'Take back the pages', leading: 'You turn the pages', close: 'Close book' },
  start: () => ({ page: 1 }),
  readPlace: raw => (Number.isInteger(raw?.page) && raw.page >= 1 && raw.page <= 100_000 ? { page: raw.page } : null),
});

const Video = lazy(() => import('./visit/SharedVideo.jsx').then(module => ({ default: module.SharedVideo })));
const VideoPicker = lazy(() => import('./visit/VideoPicker.jsx').then(module => ({ default: module.VideoPicker })));

/** Watching a video together. Each end plays its own copy, so the call carries only where it is. */
export const watchTogether = Object.freeze({
  label: 'Watch together', about: 'A film or an episode from the Library', icon: IconMovie, Picker: VideoPicker, View: Video,
  words: { name: 'Video', start: 'Watch', give: 'Let them lead', take: 'Take back the lead', leading: 'You lead the video', close: 'Close video' },
  start: () => beginning, readPlace: readWatchPlace,
});
