import { createContext, useContext } from 'react';

// Tablet practice and other clients outside the screen host stay independent.
export const standalone = Object.freeze({ mode: 'standalone', grant: null, isCurrent: () => true });
export const PianoOwnership = createContext(standalone);
export const usePianoOwnership = () => useContext(PianoOwnership);
