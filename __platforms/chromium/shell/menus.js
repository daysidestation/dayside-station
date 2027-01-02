/** Where a right-click lands. Chromium itself groups two or more items for one place into a submenu. */
export const places = [
  { id: 'page', label: 'On a page' },
  { id: 'selection', label: 'On selected text' },
  { id: 'link', label: 'On a link' },
  { id: 'image', label: 'On a picture' },
  // Only at the addresses an item names itself (`sites`), and on a player there too: Chromium does not count that as the page.
  { id: 'media', label: 'On a page that can play', contexts: ['page', 'video', 'audio'] },
];

export const menusOf = features => new Map(features.flatMap(f => (f.menus ?? []).map(menu => [f.id + '/' + menu.id, menu])));

export const offered = (menus, place) => [...menus].filter(([, menu]) => menu.contexts.includes(place)).map(([id]) => id);

/** The ids shown in each place. Until the person chooses, each place gets its most specific item, so nothing nests. */
export function menuChoice(menus, saved) {
  return Object.fromEntries(places.map(({ id: place }) => {
    const ids = offered(menus, place);
    const [first] = ids.toSorted((a, b) => menus.get(a).contexts.length - menus.get(b).contexts.length);
    return [place, saved?.[place]?.filter(id => ids.includes(id)) ?? (first ? [first] : [])];
  }));
}

/** What to register: one entry per item, in the places it was chosen for. */
export function menuItems(menus, saved) {
  const choice = menuChoice(menus, saved);
  return [...menus].map(([id, { label }]) => ({ id, title: label, contexts: places.filter(p => choice[p.id].includes(id)).flatMap(p => p.contexts ?? [p.id]) }))
    .filter(item => item.contexts.length);
}
