// What this invented household has on display: seven tabs, with a shelf of each kind of
// cover, one of mixed shapes, a title with no picture, a shelf with too few titles for a
// row, and one long enough for several pages.
const SHAPE = { tall: 'poster', vertical: 'poster', square: 'square', landscape: 'wide' };

/** `count` titles, their shapes in turn from `shapes` (`none`: no picture and no shape said). */
const titles = (id, count, shapes, { parent = null, type = 'movie', source = 'plex' } = {}) => Array.from({ length: count }, (_, i) => {
  const shape = shapes[i % shapes.length];
  const none = shape === 'none';
  return {
    id: `${source}:9${id}${i + 1}`, title: `${none ? 'No Picture For' : 'Sample'} ${id} ${i + 1}`, type,
    parentTitle: parent && `${parent} ${i + 1}`, art: { url: none ? null : `/fixture-art/${SHAPE[shape]}-${i}.svg`, shape: none ? null : shape },
  };
});
const shelf = (id, name, note, held) => ({ id, name, note, held });

const SHELVES = [
  shelf('winter', 'Winter', 'Until 6 January', titles(1, 13, ['tall', 'square', 'tall', 'tall', 'square'])),
  shelf('magazines', 'Magazines', 'Newest issues', titles(2, 12, ['tall'], { parent: 'Issue', type: 'issue', source: 'komga' })),
  shelf('comics', 'Comics', 'Changes every Monday', titles(3, 150, ['tall', 'tall', 'none'], { parent: 'Book', type: 'issue', source: 'komga' })),
  shelf('albums', 'Albums', 'Changes every day', titles(4, 10, ['square'], { type: 'album' })),
  shelf('talks', 'Talks', null, titles(5, 9, ['landscape'], { type: 'episode' })),
  shelf('few', 'Two of a kind', 'Chosen by hand', titles(6, 2, ['tall'])),
];
const TABS = [
  ['highlights', 'Highlights', ['winter', 'magazines', 'comics', 'albums', 'talks']], ['christmas', 'Christmas', ['winter', 'albums']],
  ['films', 'Films', ['few', 'winter', 'comics']], ['music', 'Music', ['albums']], ['reading', 'Reading', ['magazines', 'comics']],
  ['kids', 'Kids', ['comics', 'winter']], ['documentaries', 'Documentaries', ['talks']],
];
const date = '2026-01-05';

/** `GET /media/displays` (with `path` null) or `/media/displays/:id`, as [body, status]. */
export function displaysAnswer(id, search, { onDisplay = false } = {}) {
  const query = new URLSearchParams(search);
  if (!id) {
    if (!onDisplay) return [{ date, pending: false, tab: null, tabs: [], displays: [], mayArrange: false }, 200];
    const [tab, , held] = TABS.find(([each]) => each === query.get('tab')) ?? TABS[0];
    return [{
      date, pending: false, tab, tabs: TABS.map(([each, name]) => ({ id: each, name })),
      displays: held.map((each) => SHELVES.find((one) => one.id === each)).map(({ held: all, ...rest }) => ({ ...rest, rows: 1, total: all.length, titles: all.slice(0, 12) })),
      mayArrange: true,
    }, 200];
  }
  const found = onDisplay && SHELVES.find((one) => one.id === id);
  if (!found) return [{ error: 'Nothing on display under this name', code: 'DISPLAY_NOT_FOUND' }, 404];
  const skip = Number(query.get('skip')) || 0;
  const take = Number(query.get('take')) || 60;
  return [{ date, id, pending: false, name: found.name, note: found.note, filledWith: ['Everything in the chosen lists'], order: 'sample.1', total: found.held.length, skip, take, titles: found.held.slice(skip, skip + take) }, 200];
}
