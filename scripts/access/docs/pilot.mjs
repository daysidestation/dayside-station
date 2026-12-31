// Disposable test input only. No approvals, exemptions or execution adapters.
import { registeredGuides } from './guides.mjs';

const docs = new Set([
  '__docs/reference/api/guides/inspect-tags.md',
  '__docs/reference/api/guides/assign-tag.md',
  '__capabilities/device-dispatch/api.docs/tag-revisions.md',
]);

function requireTest() {
  if (process.env.NODE_ENV !== 'test') throw new Error('NFC pilot requires a disposable test environment');
}

export function previewPilot(paths, read, sourceRows) {
  requireTest();
  const rows = sourceRows.map(row => {
    if (row.owner !== '__capabilities/device-dispatch' ||
        !['nfc.household~map', 'nfc.household~read'].includes(row.id)) return row;
    if (row.publication?.visibility !== 'withheld') throw new Error('Unexpected NFC pilot classification');
    return { ...row, publication: { visibility: 'published' } };
  });
  const files = Object.fromEntries([...docs].map(path => [path,
    read(path).replace(/^publication: withheld$/m, 'publication: published')]));
  const guides = registeredGuides(paths, path => files[path] ?? read(path), rows);
  return { rows, guides, files };
}
