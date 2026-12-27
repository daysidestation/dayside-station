// An unmeasured exercise card can use recent data. Only the measured wide
// variant needs the workout archive, and phone pairs omit the session list.
export function diaryNeeds(tab, visibleIds, frames = {}) {
  const needs = { day: false, recent: false, weight: false, exerciseArchive: false };
  for (const id of visibleIds) {
    const tile = tab.tiles[id];
    switch (tile?.type) {
      case 'budget':
      case 'mealLog':
      case 'dayInput':
        needs.day = true;
        break;
      case 'deficit':
      case 'week':
        needs.recent = true;
        break;
      case 'bodyComposition':
        needs.composition = true;
        break;
      case 'weight':
        needs.weight = true;
        break;
      case 'exercise':
        if (!frames[id]?.compact) needs.day = true;
        if (frames[id]?.wide && tile.history !== 'recent') needs.exerciseArchive = true;
        else needs.recent = true;
        break;
    }
  }
  return needs;
}
