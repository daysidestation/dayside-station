// A cover is a look: it opens the title's page (a collection's list, any other
// title's details) and never plays, whatever the title is.
import { useCallback } from 'react';
import { isCollection, useItemVerbs } from '../household/useItemVerbs.jsx';
import { toItem } from '../household/householdModel.js';
import mediaLog from '../logging/mediaLog.js';

export function useOpenTitle() {
  const { run } = useItemVerbs();
  return useCallback((title, where) => {
    const item = toItem({ ...title, thumbnail: title.art?.url ?? null });
    mediaLog.displayTitleOpened({ contentId: item.id, ...where });
    run(isCollection(item) ? 'open' : 'details', item, { via: 'display' });
  }, [run]);
}

export default useOpenTitle;
