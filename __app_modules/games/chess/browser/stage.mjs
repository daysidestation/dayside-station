import { IconChessKnight } from '@tabler/icons-react';
import { lazy } from 'react';
import { useSharedChess } from './call/useSharedChess.js';

const View = lazy(() => import('./call/SharedChess.jsx').then(module => ({ default: module.SharedChess })));
const Picker = lazy(() => import('./call/ChessPicker.jsx').then(module => ({ default: module.ChessPicker })));

/**
 * A live chess game between the two ends of a call: a stage provider, in the shape Calling's `portable/providers.mjs`
 * describes. The call carries only the game's id. The chess server holds the game, so nobody leads it, and closing it
 * here leaves it there.
 */
export const playChess = Object.freeze({
  label: 'Play chess', about: 'A game between the two of you', icon: IconChessKnight, Picker, View, useLive: useSharedChess, inCallOnly: true,
  words: { name: 'Board', start: 'Play', close: 'Put the board away' },
  start: () => ({ open: true }),
  readPlace: raw => (raw?.open === true ? { open: true } : null),
});
