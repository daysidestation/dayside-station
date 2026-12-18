/**
 * The location store's vendor is an adapter detail. Its name may not appear in
 * the domain, the application layer or the HTTP API, so replacing the store
 * never touches them.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
// Home Assistant (presence) is an adapter detail too: only adapters/ reads it.
const VENDORS = /geo\s*pulse|own\s*tracks|home\s*assistant|device_tracker/i;
const NEUTRAL_LAYERS = ['domain', 'application', 'api'];

function files(dir) {
  let out = [];
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(files(path));
    else if (/\.(mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

describe('location vendor neutrality', () => {
  it('no vendor name in domain, application or api', () => {
    const offenders = NEUTRAL_LAYERS
      .flatMap((layer) => files(join(ROOT, layer)))
      .filter((path) => VENDORS.test(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path));
    expect(offenders).toEqual([]);
  });

  it('scans real files', () => {
    expect(files(join(ROOT, 'domain')).length).toBeGreaterThan(0);
    expect(files(join(ROOT, 'application')).length).toBeGreaterThan(0);
  });
});
