// The cover opens a page. Only its separate action starts playback.
import { createContext, useCallback } from 'react';
import { isCollection, useItemVerbs } from '../household/useItemVerbs.jsx';
import { toItem } from '../household/householdModel.js';
import mediaLog from '../logging/mediaLog.js';

export const ShelfPlayback = createContext(null);

function shelfItem(title) {
  const item = toItem({ ...title, thumbnail: title.art?.url ?? null });
  if (item.type === 'directory') item.itemType = 'container';
  return item;
}

export function useOpenTitle() {
  const { run, overlays } = useItemVerbs();
  const openTitle = useCallback((title, where) => {
    const item = shelfItem(title);
    mediaLog.displayTitleOpened({ contentId: item.id, ...where });
    run(isCollection(item) ? 'open' : 'details', item, { via: 'display' });
  }, [run]);
  const playTitle = useCallback(title => {
    const item = shelfItem(title);
    if (!isCollection(item)) run('playNow', item, { via: 'display' });
  }, [run]);
  return { openTitle, playTitle, overlays };
}

export default useOpenTitle;
