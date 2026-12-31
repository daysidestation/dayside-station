import { LibraryPicker } from './LibraryPicker.jsx';

const words = { find: 'Find a book', hint: 'Find a comic or picture book', none: 'No book by that name.' };
/** Sheet music is on the same shelf and has its own place at the piano. */
const fits = row => !row.metadata?.labels?.includes('sheet music');

/** Finds a book in the Library, by itself or inside its series. */
export function BookPicker(props) { return <LibraryPicker source="komga" fits={fits} words={words} {...props} />; }
