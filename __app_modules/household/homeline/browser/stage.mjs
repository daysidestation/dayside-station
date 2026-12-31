import { IconScreenShare } from '@tabler/icons-react';
import { lazy } from 'react';
import { stopCapture } from './stage/captures.js';
import { useSharedScreen } from './stage/useSharedScreen.js';

const View = lazy(() => import('./stage/SharedScreen.jsx').then(module => ({ default: module.SharedScreen })));
const Picker = lazy(() => import('./stage/ScreenPicker.jsx').then(module => ({ default: module.ScreenPicker })));

/**
 * The caller's computer screen beside a call: a stage provider, in the shape Calling's `portable/providers.mjs` describes.
 * Its item is the share the station opened, so the id is also the opening. Nobody leads it.
 */
export const shareScreen = Object.freeze({
  label: 'Share my screen', about: 'A tab, a window or the whole screen', icon: IconScreenShare, Picker, View, useLive: useSharedScreen, inCallOnly: true,
  onClose: item => stopCapture(item.id),
  words: { name: 'Screen', start: 'Share', close: 'Stop sharing' },
  start: () => ({ open: true }),
  readPlace: raw => (raw?.open === true ? { open: true } : null),
});
