#!/usr/bin/env node
/**
 * Copies app state out of auth/ folders (they are not credentials):
 *   users/{u}/auth/login.yml  -> users/{u}/account/login.yml
 *   system/auth/sessions.yml  -> system/state/auth-sessions.yml
 *
 * Dry run by default; --apply writes. Idempotent. Refuses to overwrite an
 * existing, different target. Never deletes anything: the old copy remains and
 * the operator removes it. Never prints file contents.
 *
 * Usage: node migrate-auth-state-out-of-auth.mjs [dataDir] [--apply]
 *   dataDir defaults to $DAYSIDE_BASE_PATH/data
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function planMigration(dataDir) {
  const plan = [];
  const usersDir = path.join(dataDir, 'users');
  if (fs.existsSync(usersDir)) {
    for (const entry of fs.readdirSync(usersDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const from = `users/${entry.name}/auth/login.yml`;
      if (fs.existsSync(path.join(dataDir, from))) plan.push({ from, to: `users/${entry.name}/account/login.yml` });
    }
  }
  if (fs.existsSync(path.join(dataDir, 'system/auth/sessions.yml'))) {
    plan.push({ from: 'system/auth/sessions.yml', to: 'system/state/auth-sessions.yml' });
  }
  return plan;
}

export function runMigration({ dataDir, apply = false, log = console.log }) {
  const result = { planned: 0, copied: 0, alreadyDone: 0, conflicts: 0 };
  for (const { from, to } of planMigration(dataDir)) {
    result.planned++;
    const src = path.join(dataDir, from);
    const dst = path.join(dataDir, to);
    if (fs.existsSync(dst)) {
      if (fs.readFileSync(src).equals(fs.readFileSync(dst))) {
        result.alreadyDone++;
        log(`already migrated: ${to} (old copy remains at ${from}; delete when ready)`);
      } else {
        result.conflicts++;
        log(`CONFLICT: ${to} exists and differs from ${from}; not overwriting`);
      }
      continue;
    }
    if (!apply) { log(`would copy ${from} -> ${to}`); continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
    result.copied++;
    log(`copied ${from} -> ${to} (old copy remains; delete when ready)`);
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const positional = args.find((a) => !a.startsWith('--'));
  const dataDir = positional || (process.env.DAYSIDE_BASE_PATH ? path.join(process.env.DAYSIDE_BASE_PATH, 'data') : null);
  if (!dataDir) { console.error('usage: migrate-auth-state-out-of-auth.mjs <dataDir> [--apply]'); process.exit(2); }
  const res = runMigration({ dataDir, apply });
  console.log(`${apply ? 'applied' : 'dry run (pass --apply to write)'}: ${JSON.stringify(res)}`);
  process.exit(res.conflicts ? 1 : 0);
}
