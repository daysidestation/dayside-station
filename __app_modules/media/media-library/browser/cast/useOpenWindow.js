// cast/useOpenWindow.js: Open in a new window, for every menu that offers it.
import { useCallback, useContext, useMemo } from 'react';
import { DispatchContext } from './DispatchProvider.jsx';
import { hasWindows, openTitleWindow } from '../lib/openWindow.js';
import mediaLog from '../logging/mediaLog.js';

/** @returns {{ offered: boolean, open: (item: { id: string, title?: string }) => boolean }} */
export function useOpenWindow() {
  const recordLocal = useContext(DispatchContext)?.recordLocal;
  const offered = useMemo(() => hasWindows(), []);
  const open = useCallback((item) => {
    const opened = openTitleWindow(item.id);
    mediaLog.windowOpened({ contentId: item.id, opened });
    if (!opened) recordLocal?.({ kind: 'openWindow', phase: 'failed', item: { contentId: item.id, title: item.title ?? null }, reason: 'This browser blocked the window. Allow pop-ups for this site, then try again.' });
    return opened;
  }, [recordLocal]);
  return useMemo(() => ({ offered, open }), [offered, open]);
}

export default useOpenWindow;
