// Read-only release planning. Never rewrite draft statuses or sign a catalog.
import { readFile, readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { indexStarterCatalog, resolvePackClosure } from '../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';

const MB = 1_000_000;
// Decimal MB. The recommended download is a subset of each category.
const limits = new Map(Object.entries({
  movies: [110, 1500], tv: [100, 1500], fitness: [255, 2400],
  audiobooks: [100, 800], music: [80, 600], magazines: [55, 400],
  books: [35, 300], artwork: [20, 200], photos: [10, 100], piano: [25, 250],
  'sheet-music': [10, 100], school: [50, 350],
}));

export function planStorage(packs, targets, otherBytes = 0) {
  if (!Number.isSafeInteger(otherBytes) || otherBytes < 0) throw Error('Expected nonnegative additional bytes');
  const selected = new Set(resolvePackClosure({ catalogVersion: 1, packs }, targets));
  const byCategory = new Map(Array.from(limits, ([category, [first, all]]) =>
    [category, { category, firstBytes: 0, firstLimit: first * MB, bytes: 0, limit: all * MB }]));
  const pending = [];
  for (const pack of packs) {
    const row = byCategory.get(pack.category);
    if (!row) throw Error('Allocate a budget for ' + pack.category);
    if (!Number.isSafeInteger(pack.bytes) || pack.bytes < 0) throw Error('Invalid size for ' + pack.id);
    if (pack.releaseStatus === 'pending-rights') pending.push(pack.id);
    row.bytes += pack.bytes;
    if (selected.has(pack)) row.firstBytes += pack.bytes;
  }
  const rows = [...byCategory.values()];
  const firstBytes = rows.reduce((sum, row) => sum + row.firstBytes, 0);
  const bytes = rows.reduce((sum, row) => sum + row.bytes, 0);
  const missing = rows.filter(row => !row.firstBytes).map(row => row.category);
  const over = rows.filter(row => row.bytes > row.limit || row.firstBytes > row.firstLimit).map(row => row.category);
  const withinBudget = !over.length && firstBytes < 1000 * MB && bytes + otherBytes <= 9000 * MB;
  return { rows, firstBytes, bytes, otherBytes, withinBudget, missing, over, pending };
}

async function main(args) {
  const [catalogFile, other, ...choices] = args;
  let packs, targets;
  if (catalogFile) {
    if (!other || !/^\d+$/.test(other) || !choices.length) throw Error('Expected catalog.json OTHER_BYTES pack@version ...');
    const catalog = JSON.parse(await readFile(catalogFile, 'utf8'));
    indexStarterCatalog(catalog);
    packs = catalog.packs;
    targets = choices.map(choice => {
      const [packId, version, ...extra] = choice.split('@');
      if (!packId || !version || extra.length) throw Error('Expected pack@version');
      return { packId, version };
    });
  } else {
    const root = new URL('../../../__capabilities/starter-library/packs/', import.meta.url);
    packs = [];
    for (const dir of await readdir(root, { withFileTypes: true })) {
      if (dir.isDirectory()) packs.push(JSON.parse(await readFile(new URL(dir.name + '/pack.json', root), 'utf8')));
    }
    targets = packs.filter(pack => !['fitness-shows', 'piano-foundations'].includes(pack.id))
      .map(({ id: packId, version }) => ({ packId, version }));
  }
  const { rows, ...summary } = planStorage(packs, targets, Number(other ?? 0));
  console.table(rows);
  console.log(catalogFile ? 'Capacity and coverage only' : 'Draft estimate only. Excludes retained objects.', summary);
  if (!summary.withinBudget || (catalogFile && summary.missing.length)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
