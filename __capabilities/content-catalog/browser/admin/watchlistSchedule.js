import { isMap, isSeq, parseDocument } from 'yaml';

export const editionLabel = key => ({ nirv: 'NIrV', kjvf: 'KJV (footnotes)', readers: 'Readers' }[key] || key?.toUpperCase());
export const volumeLabel = key => ({
  nt: 'New Testament', ot: 'Old Testament', pgp: 'Pearl of Great Price',
  dc: 'Doctrine and Covenants', bom: 'Book of Mormon',
}[key] || key.toUpperCase());

export function weekKey(item) {
  return [item.waitUntil, item.skipAfter].join('/');
}

export function groupedWeeks(items) {
  const groups = new Map();
  for (const item of items) {
    const key = weekKey(item);
    if (!groups.has(key)) groups.set(key, { key, start: item.waitUntil, end: item.skipAfter, items: [] });
    groups.get(key).items.push(item);
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// Keep household calendar dates independent of the device's time zone.
const showDate = (iso, options) => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
export const monthTitle = iso => showDate(iso, { month: 'long', year: 'numeric' });
export function dateRange({ start, end }) {
  const year = start.slice(0, 4) !== end.slice(0, 4) ? 'numeric' : undefined;
  const first = showDate(start, { month: 'short', day: 'numeric', year });
  if (start === end) return first;
  const month = start.slice(0, 7) === end.slice(0, 7) ? undefined : 'short';
  return first + ' – ' + showDate(end, { month, day: 'numeric', year });
}

export function scheduleWarnings(before, after) {
  if (!before || !after) return [];
  const warnings = [];
  const ids = new Set(after.items.map(item => item.uid));
  const removed = before.items.filter(item => !ids.has(item.uid)).length;
  if (removed) warnings.push(removed + ' readings will leave this schedule.');
  if (before.translationStrategy !== after.translationStrategy ||
      JSON.stringify(before.versions) !== JSON.stringify(after.versions)) {
    warnings.push('Translation requirements will change. Existing progress will be retained.');
  }
  if (before.eligible && !after.eligible) warnings.push('This list will no longer support the scripture schedule.');
  return warnings;
}

function findRow(doc, uid) {
  const groups = doc.get('sections')?.items ?? [doc];
  for (const section of groups) {
    const rows = section.get('items')?.items;
    const index = rows?.findIndex(row => isMap(row) && row.get('uid') === uid);
    if (index >= 0) return { rows, index, row: rows[index] };
  }
  throw new Error('Reading unavailable. Reload the schedule.');
}

// Keep AST nodes, including unknown keys, scalar styles and comments. Never
// reconstruct the document from the display-only playback projection.
export function editSchedule(yaml, change) {
  const doc = parseDocument(yaml);
  if (doc.errors.length) throw doc.errors[0];
  if (change.metadata) {
    doc.setIn(['metadata', change.metadata], change.value);
  } else if (change.volume) {
    if (!change.editions.length) throw new Error('Select at least one translation.');
    const path = ['metadata', 'versions', change.volume];
    const sequence = doc.getIn(path);
    if (!isSeq(sequence)) throw new Error('Edit the translation list in YAML.');
    sequence.items = change.editions.map(key =>
      sequence.items.find(item => item.value === key) || doc.createNode(key));
  } else {
    const { rows, index, row } = findRow(doc, change.uid);
    if (typeof change.hold === 'boolean') row.set('hold', change.hold);
    if (change.start) {
      if (!change.end || change.end < change.start) throw new Error('End date must be on or after the start date.');
      row.set('wait_until', change.start);
      row.set('skip_after', change.end);
    }
    if (change.target) {
      const to = findRow(doc, change.target);
      if (to.rows !== rows) throw new Error('Use the list editor to move readings between sections.');
      const dest = to.index + Number(Boolean(change.after)) - Number(index < to.index);
      rows.splice(index, 1);
      rows.splice(dest, 0, row);
    }
  }
  return doc.toString({ lineWidth: 0 });
}
