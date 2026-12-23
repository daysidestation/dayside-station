/** A freshly rendered demo household in a temporary folder, read through the app's own config. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigService } from '../../__backend/src/0_system/config/index.mjs';
import { createSecretsProvider } from '../../__backend/src/1_adapters/secrets/createSecretsProvider.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const TIME_ZONE = 'America/New_York';
export const TODAY = '2026-12-22';

export function renderDemoHousehold({ timeZone = TIME_ZONE } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-household-'));
  const dataDir = path.join(work, 'data');
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, [
    'HOUSEHOLD_NAME=The Demo Family', `TIMEZONE=${timeZone}`,
    'PUBLIC_HOST=dayside.example.com', 'LAN_HOST=192.0.2.20:3111', '',
  ].join('\n'));
  const rendered = spawnSync('bash', [
    path.join(ROOT, 'tools/config/render-examples.sh'), path.join(ROOT, '__docs/configuration/demo/data'), dataDir, values,
  ], { encoding: 'utf8' });
  if (rendered.status !== 0) throw new Error(rendered.stderr);
  const users = fs.readdirSync(path.join(dataDir, 'users')).map((id) => ({ id, name: id }));
  return {
    work, dataDir, mediaDir: path.join(work, 'media'), users,
    config: () => createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider }),
    dispose: () => fs.rmSync(work, { recursive: true, force: true }),
  };
}

/** Every file under a folder with its contents, for comparing two runs. */
export function snapshotTree(folder) {
  const out = {};
  if (!fs.existsSync(folder)) return out;
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    out[path.relative(folder, file)] = fs.readFileSync(file).toString('base64');
  }
  return out;
}
