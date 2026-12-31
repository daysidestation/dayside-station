// habits/useReading.js
// Reading from a menu, for every surface that has one: "Read on Den TV" sends it to where Read goes
// (useReadDestination.js), or to the one screen a menu names, "Read here" opens the reader on this device, and with no place known yet Read asks.
import { useCallback } from 'react';
import { useNav } from '../shell/NavProvider.jsx';
import { useReadDestination } from './useReadDestination.js';

const ON_SCREEN = 'readOn:';
/** Whether a menu entry's kind reads something. `readOn:<device id>` names the screen in the kind. */
export const isReadKind = (kind) => kind === 'read' || kind === 'readHere' || String(kind).startsWith(ON_SCREEN);

/**
 * @param {{ verb?: string }} [options] as useReadDestination has it
 * @returns {{ label: string, elsewhere: boolean, asks: boolean, screens: object[], read: (kind: string, item: object, push?: Function) => 'ask'|'cast'|'read' }} `push`: a surface's own way to open a page
 */
export function useReading({ verb } = {}) {
  const { push: open } = useNav();
  const { elsewhere, asks, label, screens, send, choseHere } = useReadDestination({ verb });
  const read = useCallback((kind, { id, title }, push = open) => {
    if (kind.startsWith(ON_SCREEN)) { send({ contentId: id }, title ?? null, [kind.slice(ON_SCREEN.length)]); return 'cast'; }
    if (kind === 'read' && asks) return 'ask';
    if (kind === 'read' && elsewhere) { send({ contentId: id }, title ?? null); return 'cast'; }
    if (elsewhere || asks) choseHere();
    push('read', { contentId: id, ...(title ? { label: title } : {}) });
    return 'read';
  }, [asks, elsewhere, send, choseHere, open]);
  return { label, elsewhere, asks, screens, read };
}
