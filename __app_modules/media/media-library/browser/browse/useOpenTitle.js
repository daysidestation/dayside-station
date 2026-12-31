// The cover opens a page. Only its separate action starts playback.
import { createContext, useCallback } from 'react';
import { isCollection, useItemVerbs } from '../household/useItemVerbs.jsx';
import { toItem } from '../household/householdModel.js';
import mediaLog from '../logging/mediaLog.js';
import { isOwnId } from './displaysMemory.js';

/** A title of a display as every verb knows it. */
export function titleItem(title) {
  const item = toItem({ ...title, thumbnail: title.art?.url ?? null });
  if (item.type === 'directory') item.itemType = 'container';
  return item;
}

export const ShelfPlayback = createContext(null);

export function useOpenTitle() {
  const { run, overlays } = useItemVerbs();
  const openTitle = useCallback((title, where) => {
    const item = titleItem(title);
    // What stands on a display of somebody's own is theirs to know.
    mediaLog.displayTitleOpened({ ...(!isOwnId(where.display) && { contentId: item.id }), ...where });
    run(isCollection(item) ? 'open' : 'details', item, { via: 'display' });
  }, [run]);
  const playTitle = useCallback(title => {
    const item = titleItem(title);
    if (!isCollection(item)) run('playNow', item, { via: 'display' });
  }, [run]);
  return { openTitle, playTitle, overlays };
}

export default useOpenTitle;
