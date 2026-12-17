import { createHash } from 'node:crypto';
import { checkSurfaceCoverage, inventoryCatalog } from './surfaceCatalog.mjs';

const channels = new Set(['http', 'spa', 'cli', 'job', 'ws', 'mqtt']);

export function hasInventoryOwner(owner) {
  return typeof owner === 'string' && !!owner.trim() && !/^(unknown|unassigned|unattributed)$/i.test(owner.trim());
}

// Even operation strings can contain private paths, topics or caller identifiers.
function redact({ channel, surfaceId, operation }) {
  return {
    channel: channels.has(channel) ? channel : 'unknown',
    selector: createHash('sha256').update(JSON.stringify([channel, surfaceId, operation])).digest('hex'),
  };
}

export function captureRelease({ build, mounted, registrations, opaque = [] }) {
  if (typeof build !== 'string' || !/^[a-f0-9]{64}$/.test(build)) throw new Error('A SHA-256 build digest is required');
  const catalog = inventoryCatalog(registrations);
  const coverage = checkSurfaceCoverage({ catalog, mounted, opaque });
  const missing = new Map();
  for (const row of [
    ...coverage.unclassified, ...coverage.pendingEnforcement, ...coverage.legacyHeld, ...coverage.unmounted,
    ...coverage.dataOperationsWithoutProjection, ...coverage.effectsWithoutTarget,
    ...catalog.surfaces().filter(row => !channels.has(row.channel) || !row.surfaceId || !row.operation || !hasInventoryOwner(row.owner)),
  ]) {
    const entry = redact(row);
    missing.set(entry.selector, entry);
  }
  const duplicates = coverage.duplicateOperations.map(redact);
  const registered = new Set();
  for (const row of catalog.surfaces()) {
    const entry = redact(row);
    if (registered.has(entry.selector)) duplicates.push(entry);
    registered.add(entry.selector);
  }
  const ready = mounted.length > 0 && !missing.size && !duplicates.length && !opaque.length;
  return { build, missing: [...missing.values()], duplicates, opaque: opaque.map(redact), ready };
}
