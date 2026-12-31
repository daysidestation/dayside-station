import { IconBook2 } from '@tabler/icons-react';
import { lazy } from 'react';

const Stage = lazy(() => import('./visit/SharedBook.jsx').then(module => ({ default: module.SharedBook })));
const Picker = lazy(() => import('./visit/BookPicker.jsx').then(module => ({ default: module.BookPicker })));

/** Reading a comic or picture book together: a visit's activity, in the shape Calling's `portable/providers.mjs` describes. */
export const readTogether = Object.freeze({
  label: 'Read together', about: 'A comic or picture book from the Library', icon: IconBook2, Picker, Stage, turnsWithArrows: true,
  words: { name: 'Book', start: 'Read', give: 'Let them turn pages', take: 'Take back the pages', leading: 'You turn the pages', close: 'Close book' },
  start: () => ({ page: 1 }),
  readPlace: raw => (Number.isInteger(raw?.page) && raw.page >= 1 && raw.page <= 100_000 ? { page: raw.page } : null),
});
