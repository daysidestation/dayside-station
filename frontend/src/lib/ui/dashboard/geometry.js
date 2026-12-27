// Reflow consecutive three-column rows in reading order. Keep explicit pairs
// and full-width rows intact so the saved width controls still apply.
function twoColumns(rows) {
  const result = []
  let pending = []
  function flush() {
    while (pending.length) result.push({ tiles: pending.splice(0, 2) })
  }
  for (const row of rows) {
    if (row.tiles.length === 3) pending.push(...row.tiles)
    else {
      flush()
      result.push(row)
    }
  }
  flush()
  return result
}

export function resolveRows(tab, width, { catalog: tileTypes, canSwap, viewport }) {
  const phone = viewport == null ? width < 768 : viewport <= 1000
  const desktop = viewport <= 1200 && !phone ? twoColumns(tab.rows) : tab.rows
  const rows = [];
  const stack = ids => {
    for (const id of ids) rows.push({ tiles: [id], widths: [6], swappable: false });
  };

  for (const row of (phone && tab.phone) || desktop) {
    const { tiles, widths = tiles.map(() => 1) } = row;
    if (tiles.length === 1 || (phone && !tab.phone)) {
      stack(tiles);
      continue;
    }

    const split = width < 960 && tiles.length === 3;
    const members = split ? tiles.slice(0, 2) : tiles;
    const spans = split ? [3, 3] : widths.map(value => value * 6 / widths.reduce((sum, n) => sum + n, 0));
    const swappable = width >= 960 && row.swapWidths === true && (canSwap?.(tab, row) ?? true);
    const fits = members.every((id, index) => {
      const type = tileTypes[tab.tiles[id].type];
      const span = swappable ? 2 : spans[index];
      return type.widths.includes(span) && (!phone || type.phoneHalf)
        && width * span / 6 >= (phone ? 128 : type.minWidth);
    });

    if (!fits || (width < 960 && spans.includes(2))) stack(members);
    else rows.push({ tiles: members, widths: spans, swappable });
    if (split) stack(tiles.slice(2));
  }
  return rows;
}
