/** Rotate groups and interleave them without repeating an item. */
export function rotateGroups(groups, day) {
  const active = groups.filter(group => Array.isArray(group) && group.length).map(group => {
    const offset = ((day % group.length) + group.length) % group.length;
    return [...group.slice(offset), ...group.slice(0, offset)];
  });
  if (!active.length) return [];
  const start = ((day % active.length) + active.length) % active.length;
  const cursors = active.map(() => 0), out = [], seen = new Set();
  let remaining = active.reduce((sum, group) => sum + group.length, 0);
  while (remaining) {
    for (let i = 0; i < active.length; i++) {
      const index = (start + i) % active.length;
      if (cursors[index] >= active[index].length) continue;
      const item = active[index][cursors[index]++]; remaining--;
      const id = typeof item === 'object' && item !== null ? item.id : item;
      if (!seen.has(id)) { seen.add(id); out.push(item); }
    }
  }
  return out;
}
