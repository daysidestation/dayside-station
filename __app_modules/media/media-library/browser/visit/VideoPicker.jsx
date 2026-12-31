import { LibraryPicker } from './LibraryPicker.jsx';

const words = { find: 'Find a video', hint: 'Find a film or an episode', none: 'No video by that name.' };
/** The same shelf holds music and photos. */
const VIDEO = new Set(['movie', 'episode', 'show', 'season', 'clip', 'video']);
const fits = row => VIDEO.has(row.metadata?.type ?? row.type);

/** Finds a video in the Library, by itself or inside its show and season. */
export function VideoPicker(props) { return <LibraryPicker source="plex" fits={fits} words={words} {...props} />; }
