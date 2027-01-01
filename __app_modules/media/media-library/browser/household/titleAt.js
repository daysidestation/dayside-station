// household/titleAt.js
// Which title is drawn at a place on the page. Whatever draws one says so on its element (`titleProps`): a cover
// (shared/CoverArt.jsx, browse/CoverShelf.jsx) and a row's ⋯ (ItemMenu.jsx) do it themselves, so a page that draws
// titles with them has nothing to add. TitleMenu.jsx asks here what a right-click was on.
const titles = new WeakMap();
const MARKED = '[data-title-id]';
// A place that holds several titles. Its empty part belongs to none of them.
const SEVERAL = 'main, section, nav, ul, ol, dialog, [role="dialog"], [role="list"], [role="listbox"], [data-art-mix]';

/**
 * Props for the element that draws a title.
 * @param {object|null} item
 * @param {{ menu?: object|null, ref?: ((el: Element|null) => void)|null }} [options]
 *   `menu`: what the ⋯ beside it offers (ItemMenu's own props), so that a right-click offers the same
 */
export function titleProps(item, { menu = null, ref = null } = {}) {
  const id = item?.id ?? item?.contentId;
  if (!id) return ref ? { ref } : {};
  return {
    'data-title-id': String(id),
    ref: (element) => {
      if (element) titles.set(element, { item: { ...item, id }, menu });
      ref?.(element);
    },
  };
}

// A cover that stands alone on its page answers for the button or row it is in, not for the words around it.
const ONE_THING = 'button, a, li, [role="button"]';
const markedIn = (node) => [...(node.matches(MARKED) ? [node] : []), ...node.querySelectorAll(node.matches(ONE_THING) ? MARKED : `${MARKED}:not([data-art-alone])`)]
  .map((element) => titles.get(element)).filter(Boolean);

/**
 * The title drawn at `target`: the nearest element around it that is, or holds, exactly one. An element that names its
 * title itself goes before the cover in it, and the offers of a ⋯ before a cover alone.
 * @param {Element|null} target
 * @returns {{ item: object, menu: object|null }|null}
 */
export function titleAt(target) {
  let found = null;
  for (let node = target; node && node !== document.body && !node.matches(SEVERAL); node = node.parentElement) {
    const own = titles.get(node);
    if (own) { found = own.menu || !found?.menu || found.item.id !== own.item.id ? own : found; continue; }
    const here = markedIn(node);
    if (!here.length) continue;
    const [first] = here;
    if (here.some(({ item }) => item.id !== (found ?? first).item.id)) return found;
    found = here.find(({ menu }) => menu) ?? found ?? first;
  }
  return found;
}
