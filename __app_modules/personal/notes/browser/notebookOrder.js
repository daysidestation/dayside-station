/** Notebooks in tree order: each parent followed by its children, with a depth for indenting. */
export function orderNotebooks(notebooks = []) {
  const ids = new Set(notebooks.map(item => item.id));
  const children = new Map();
  for (const item of notebooks) {
    const parent = item.parentId && ids.has(item.parentId) ? item.parentId : '';
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const ordered = [];
  const visit = (parent, depth) => {
    for (const item of children.get(parent) ?? []) {
      ordered.push({ item, depth });
      if (depth < 8) visit(item.id, depth + 1);
    }
  };
  visit('', 0);
  return ordered;
}
