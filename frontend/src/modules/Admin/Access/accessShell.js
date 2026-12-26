import { createContext, useContext } from 'react';

export const Shell = createContext({ model: null, reloadModel() {}, nameOf: () => null });
/** What the frame around every Access page knows: the summary it read, and the names of people, screens, services and places. */
export const useAccessShell = () => useContext(Shell);
/** The display name of a person, screen or service, or null when there is none and the id is what there is to show. */
export const useNameOf = () => useContext(Shell).nameOf;
