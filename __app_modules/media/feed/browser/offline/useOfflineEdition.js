import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { showFeedToast } from '../feedToasts.jsx';
import { getOfflineEdition, removeOfflineEdition, saveOfflineEdition } from "./feedOfflineStore.js";
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";

const log = getLogger().child({ app: 'feed', module: 'offline-edition' });

// Keeping one item on this device to read offline: `{ label, disabled, toggle, said }` for the host's own menu or button.
// `available` is false when this browser can't look. `said` is the result for a screen reader, when the host asks for it.
export function useOfflineEdition({ item, detail = null, announce = false }) {
  const [edition, setEdition] = useState({ itemId: null, status: 'loading', downloaded: false });
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const activeVisit = useRef(null);
  const isCurrent = edition.itemId === item.id;
  const checking = !isCurrent || edition.status === 'loading';
  const lookupFailed = isCurrent && edition.status === 'error';
  const downloaded = isCurrent && edition.status === 'ready' && edition.downloaded;

  useLayoutEffect(() => {
    const visit = {};
    activeVisit.current = visit;
    setAnnouncement('');
    return () => {
      if (activeVisit.current === visit) activeVisit.current = null;
    };
  }, [item.id]);

  useEffect(() => {
    let active = true;
    setEdition({ itemId: item.id, status: 'loading', downloaded: false });
    getOfflineEdition(item.id)
      .then(value => { if (active) setEdition({ itemId: item.id, status: 'ready', downloaded: !!value }); })
      .catch(() => { if (active) setEdition({ itemId: item.id, status: 'error', downloaded: false }); });
    return () => { active = false; };
  }, [item.id]);

  const toggle = async () => {
    if (busy || checking) return;
    setBusy(true);
    setAnnouncement('');
    const visit = activeVisit.current;
    try {
      if (downloaded) {
        await removeOfflineEdition(item.id);
        setEdition(current => current.itemId === item.id
          ? { itemId: item.id, status: 'ready', downloaded: false }
          : current);
        if (announce && activeVisit.current === visit) setAnnouncement('Download removed');
        showFeedToast({ title: 'Download removed', message: 'The article remains available while online.' });
      } else {
        await saveOfflineEdition(item, detail);
        setEdition(current => current.itemId === item.id
          ? { itemId: item.id, status: 'ready', downloaded: true }
          : current);
        if (announce && activeVisit.current === visit) setAnnouncement('Available offline');
        showFeedToast({ title: 'Available offline', message: 'The article and its current readable content were downloaded to this device.' });
      }
    } catch (error) {
      log.warn('feed.offline_edition.failed', { itemId: item.id, error: error.message });
      if (announce && activeVisit.current === visit) setAnnouncement(downloaded ? "Couldn't remove the offline copy" : 'This browser could not store the article');
      showFeedToast({
        tone: 'error',
        title: downloaded ? 'Offline removal failed' : 'Offline download failed',
        message: downloaded ? "Couldn't remove the offline copy." : 'This browser could not store the article.',
      });
    } finally {
      setBusy(false);
    }
  };

  return {
    available: !lookupFailed,
    label: busy ? 'Working…' : downloaded ? 'Remove download' : 'Download',
    disabled: busy || checking,
    toggle,
    said: announcement,
  };
}
