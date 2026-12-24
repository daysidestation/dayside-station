import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { isDemoHousehold } from './demoHousehold.mjs';

let dataDir;
afterEach(() => { if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });

it('knows the demo household only by the marker its template carries', () => {
  dataDir = mkdtempSync(path.join(os.tmpdir(), 'demo-marker-'));
  const marker = path.join(dataDir, 'demo-seed.marker');
  expect(isDemoHousehold(dataDir)).toBe(false);
  for (const text of ['', 'yes', 'dayside-demo-seed-v2']) {
    writeFileSync(marker, text);
    expect(isDemoHousehold(dataDir), text).toBe(false);
  }
  writeFileSync(marker, readFileSync('__docs/configuration/demo/data/demo-seed.marker'));
  expect(isDemoHousehold(dataDir)).toBe(true);
});

it('answers no when the marker cannot be read or no folder is given', () => {
  dataDir = mkdtempSync(path.join(os.tmpdir(), 'demo-marker-'));
  mkdirSync(path.join(dataDir, 'demo-seed.marker'));
  for (const folder of [dataDir, undefined, '']) expect(isDemoHousehold(folder)).toBe(false);
});
