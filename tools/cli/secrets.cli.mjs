#!/usr/bin/env node
// tools/cli/secrets.cli.mjs — secrets housekeeping. Never prints a value except `get`.
//
//   node tools/cli/secrets.cli.mjs status
//   node tools/cli/secrets.cli.mjs keygen
//   node tools/cli/secrets.cli.mjs encrypt [--apply]                 (needs secrets.encrypted.key in system.yml)
//   node tools/cli/secrets.cli.mjs decrypt [--apply]                 (same key; refuses unless it matches every file)
//   node tools/cli/secrets.cli.mjs get <system|household|user> <service> <field> [--user NAME] [--household ID]
//   node tools/cli/secrets.cli.mjs migrate-infisical [--apply] [--overwrite] [--only <folder>/<service>]
//                                    [--from-overlay --source-project <id>]
//        (needs INFISICAL_* for an identity that can write; create-only unless --overwrite)
//
// Data folder: /usr/src/app/data in the container, else $DAYSIDE_BASE_PATH/data.

import path from 'node:path';
import { existsSync } from 'node:fs';
import { loadYamlFromPath } from '#system/utils/FileIO.mjs';
import { loadAuthTree, serviceOf, APP_STATE_SERVICES } from '#adapters/secrets/authTree.mjs';
import { isEncrypted, ENCRYPTION_META } from '#adapters/secrets/encryptedValues.mjs';
import { resolveKey } from '#adapters/secrets/keySources.mjs';
import { resolveInfisicalSettings } from '#adapters/secrets/createSecretsProvider.mjs';
import { InfisicalClient } from '#adapters/secrets/InfisicalClient.mjs';
import { parseFolder } from '#adapters/secrets/secretNames.mjs';
import { openSecrets } from '#composition/secrets/openSecrets.mjs';
import { keygen, encryptTree, decryptTree } from './secrets/fileCommands.mjs';
import { planMigration, applyMigration, parseOnly, readOverlayTree } from './secrets/migrateToInfisical.mjs';
import { lookupSecret } from './secrets/getCommand.mjs';

function dataDir() {
  if (existsSync('/.dockerenv')) return '/usr/src/app/data';
  if (!process.env.DAYSIDE_BASE_PATH) throw new Error('Set DAYSIDE_BASE_PATH to the directory holding data/');
  return path.join(process.env.DAYSIDE_BASE_PATH, 'data');
}

function systemConfig(dir) {
  const file = path.join(dir, 'system', 'config', 'system.yml');
  return existsSync(file) ? (loadYamlFromPath(file) ?? {}) : {};
}

function flag(args, name) {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? null : (args[i + 1] ?? true);
}

async function status(dir) {
  const cfg = systemConfig(dir).secrets ?? {};
  let plainFiles = 0;
  let encryptedFiles = 0;
  let appStateFiles = 0;
  const tree = loadAuthTree(dir, {
    readFile: (rel) => {
      const doc = loadYamlFromPath(path.join(dir, rel));
      if (doc && typeof doc === 'object' && APP_STATE_SERVICES.has(serviceOf(rel))) {
        appStateFiles += 1;
      } else if (doc && typeof doc === 'object') {
        const fields = Object.entries(doc).filter(([f]) => f !== ENCRYPTION_META);
        if (fields.some(([, v]) => !isEncrypted(v))) plainFiles += 1; else encryptedFiles += 1;
      }
      return doc;
    },
  });
  console.log(`provider:        ${cfg.provider ?? 'yaml'}`);
  if (cfg.encrypted?.key) console.log(`key source:      ${cfg.encrypted.key.source}`);
  console.log(`auth files:      ${tree.files.length} (${encryptedFiles} encrypted, ${plainFiles} with plain values, `
    + `${appStateFiles} app state (not encrypted))`);
}

async function migrate(dir, args) {
  const apply = Boolean(flag(args, 'apply'));
  const overwrite = Boolean(flag(args, 'overwrite'));
  const onlyArg = flag(args, 'only');
  const only = onlyArg ? parseOnly(onlyArg === true ? '' : onlyArg) : null;
  const sysCfg = systemConfig(dir);
  const cfg = sysCfg.secrets?.infisical ?? {};
  const resolved = resolveInfisicalSettings(process.env, cfg, { dataDir: dir });
  if (!resolved.configured) throw new Error(`Infisical settings missing or invalid: ${[...resolved.missing, ...resolved.invalid].join(', ')}`);
  const client = new InfisicalClient(resolved.settings);
  const existing = {};
  for (const folder of await client.listFolders()) {
    if (!parseFolder(folder)) continue;
    existing[`/${folder}`] = Object.fromEntries((await client.listSecrets({ path: `/${folder}` })).map((s) => [s.name, s.value]));
  }
  let tree;
  const readErrors = [];
  if (flag(args, 'from-overlay')) {
    // The household auth an old householdAuth overlay read, from the project it read it from.
    const sourceProject = flag(args, 'source-project');
    if (!sourceProject || sourceProject === true) throw new Error('--from-overlay needs --source-project <project id> (the project the overlay read)');
    const mappings = cfg.householdAuth ?? {};
    if (Object.keys(mappings).length === 0) throw new Error('secrets.infisical.householdAuth maps nothing; there is no overlay to migrate');
    const source = new InfisicalClient({ ...resolved.settings, projectId: sourceProject });
    const overlay = await readOverlayTree(source, mappings, sysCfg.defaultHouseholdId ?? 'default');
    tree = overlay.tree;
    readErrors.push(...overlay.errors);
  } else {
    tree = loadAuthTree(dir, { readFile: (rel) => loadYamlFromPath(path.join(dir, rel)) });
  }
  const plan = planMigration(tree, existing, { overwrite, only });
  const { rows, values } = plan;
  const errors = [...readErrors, ...plan.errors];
  for (const r of rows) console.log(`${r.folder.padEnd(20)} ${r.name.padEnd(48)} ${r.action}`);
  for (const e of errors) console.error(`error: ${e}`);
  if (rows.some((r) => r.action === 'skip:differs')) {
    console.log('skip:differs = Infisical already holds a different value (perhaps refreshed there); add --overwrite to replace it');
  }
  const missingFolders = [...new Set(rows.map((r) => r.folder))].filter((f) => !existing[f]);
  if (missingFolders.length) console.error(`create these folders in Infisical first: ${missingFolders.join(', ')}`);
  if (errors.length || (apply && missingFolders.length)) process.exitCode = 1;
  if (apply && !process.exitCode) console.log(`wrote ${await applyMigration(client, rows, values)} secrets`);
  else if (!apply) console.log('dry run — nothing written (add --apply)');
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case 'keygen':
      console.log(keygen());
      console.error('Store this key OUTSIDE the data folder (env var, key file elsewhere, or your password manager).');
      return;
    case 'status':
      return status(dataDir());
    case 'encrypt': {
      const dir = dataDir();
      const keyCfg = systemConfig(dir).secrets?.encrypted?.key;
      if (!keyCfg) throw new Error('Set secrets.encrypted.key in system/config/system.yml first');
      const key = await resolveKey(keyCfg, { dataDir: dir });
      const out = encryptTree({ dataDir: dir, key, apply: Boolean(flag(args, 'apply')) });
      for (const f of out.files) console.log(`${flag(args, 'apply') ? 'encrypted' : 'would encrypt'}  ${f}`);
      for (const b of out.backups) console.log(`plain-text backups remain: ${b} (delete them yourself once satisfied)`);
      if (!flag(args, 'apply')) console.log('dry run — nothing written (add --apply)');
      return;
    }
    case 'decrypt': {
      const dir = dataDir();
      const keyCfg = systemConfig(dir).secrets?.encrypted?.key;
      if (!keyCfg) throw new Error('Set secrets.encrypted.key in system/config/system.yml first (the key the files were encrypted with)');
      const key = await resolveKey(keyCfg, { dataDir: dir });
      const apply = Boolean(flag(args, 'apply'));
      const out = decryptTree({ dataDir: dir, key, apply });
      for (const f of out.files) console.log(`${apply ? 'decrypted' : 'would decrypt'}  ${f}`);
      if (apply) console.log('values are plain text on disk again: set secrets.provider to yaml (or move them elsewhere) before restarting');
      else console.log('dry run — nothing written (add --apply)');
      return;
    }
    case 'get': {
      const secrets = await openSecrets({ dataDir: dataDir() });
      const out = lookupSecret(secrets, args, { user: flag(args, 'user'), household: flag(args, 'household') });
      if (out.error) { console.error(out.error); process.exitCode = 1; return; }
      const { value } = out;
      process.stdout.write(typeof value === 'string' ? `${value}\n` : `${JSON.stringify(value)}\n`);
      return;
    }
    case 'migrate-infisical':
      return migrate(dataDir(), args);
    default:
      console.error('usage: secrets.cli.mjs status | keygen | encrypt [--apply] | decrypt [--apply] | get <scope> <service> <field> '
        + '| migrate-infisical [--apply] [--overwrite] [--only <folder>/<service>] [--from-overlay --source-project <id>]');
      process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
