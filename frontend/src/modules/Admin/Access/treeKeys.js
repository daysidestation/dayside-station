/**
 * The keys of a tree, for whichever element holds its rows: up and down move between the rows on show, right opens
 * a closed branch or steps into an open one, left closes an open branch or steps out to the one above, Home and End
 * go to the ends, and a typed letter goes to the next row whose name starts with it. Enter and space stay the
 * row's own (a branch opens, a leaf is followed), and the tab key leaves the tree.
 */
const ROW = '.access-tree__name, .access-tree__row--leaf a[href]';
const STEPS = { ArrowDown: 1, ArrowUp: -1 };
const nameOf = row => (row.querySelector('.access-tree__group-name, .access-tree__branch-name') ?? row).textContent;

export function nextByInitial(rows, index, key, labelOf) {
  if (key.length !== 1 || !/\S/.test(key)) return;
  const letter = key.toLowerCase();
  const remaining = [...rows.slice(index + 1), ...rows.slice(0, index)];
  return remaining.find(row => labelOf(row).trim().toLowerCase().startsWith(letter));
}

export function treeKeyDown(event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  // The disclosure and the name are two ways into the same branch.
  const disclosure = event.target.closest?.('.access-tree__toggle');
  const at = disclosure ? disclosure.parentElement.querySelector('.access-tree__name') : event.target.closest?.(ROW);
  if (disclosure && ((event.key === 'ArrowRight' && at.getAttribute('aria-expanded') === 'false')
    || (event.key === 'ArrowLeft' && at.getAttribute('aria-expanded') === 'true'))) {
    event.preventDefault();
    disclosure.click();
    return;
  }
  if (!at) return;
  const rows = [...event.currentTarget.querySelectorAll(ROW)];
  const index = rows.indexOf(at);
  const go = row => { if (row) { event.preventDefault(); row.focus(); } };
  const branch = at.matches('.access-tree__name');
  const open = at.getAttribute('aria-expanded') === 'true';
  if (event.key in STEPS) return go(rows[index + STEPS[event.key]]);
  if (event.key === 'Home') return go(rows[0]);
  if (event.key === 'End') return go(rows.at(-1));
  // A closed branch opens and an open one closes on its own row, before the key reaches here.
  if (event.key === 'ArrowRight' && branch && open) return go(rows[index + 1]);
  if (event.key === 'ArrowLeft') {
    // The branch above: the name of the item that holds the list this row is in.
    return go(at.closest('ul')?.closest('li')?.querySelector(':scope > .access-tree__row > .access-tree__name'));
  }
  go(nextByInitial(rows, index, event.key, nameOf));
}
