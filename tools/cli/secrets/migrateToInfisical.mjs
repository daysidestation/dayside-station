// tools/cli/secrets/migrateToInfisical.mjs

/**
 * Plan and apply the move of the YAML auth tree into Infisical, with the
 * de-duplication rules from the secrets design (2026-12-08):
 *
 *   household google GOOGLE_* keys  -> system google (api_key / books_api_key / cse_id)
 *   user buxfer                     -> dropped (household is the one in use)
 *   household foursquare, memos     -> dropped (user copies are the personal accounts)
 *   household payroll               -> merged into each user payroll (fields the user lacks), then dropped
 *   login, sessions                 -> never migrated (app state)
 *
 * Create-only by default: a name Infisical already holds with a different
 * value (a token refreshed there since) is reported `skip:differs` and left
 * alone; `overwrite` writes it (`update`). `only` limits the plan to one
 * folder/service.
 *
 * Rows carry folder, name and action only; values travel separately and are
 * never printed.
 */

import crypto from 'crypto';
import { encodeName, encodeValue, folderFor } from '#adapters/secrets/secretNames.mjs';
import { parseSecretValue } from '#adapters/secrets/InfisicalOverlaySecretsProvider.mjs';
import { APP_STATE_SERVICES } from '#adapters/secrets/authTree.mjs';

const NEVER = new Set(APP_STATE_SERVICES);
const GOOGLE_MOVES = { GOOGLE_API_KEY: 'api_key', GOOGLE_BOOKS_API_KEY: 'books_api_key', GOOGLE_CSE_ID: 'cse_id' };
const DROP_HOUSEHOLD = new Set(['foursquare', 'memos', 'payroll', 'google']);
const DROP_USER = new Set(['buxfer']);

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/**
 * `--only <folder-or-scope>/<service>`: `household/plex`, `user_alice/strava`,
 * `system/openai`, `system/OPENAI_API_KEY` (a flat key).
 * @returns {{folder: string, service: string}}
 */
export function parseOnly(spec) {
  const text = String(spec ?? '');
  const at = text.lastIndexOf('/');
  const folder = text.slice(0, at).replace(/^\/+/, '');
  const service = text.slice(at + 1);
  if (at <= 0 || !folder || !service) {
    throw new Error(`--only takes <folder-or-scope>/<service> (e.g. household/plex, user_alice/strava), got "${text}"`);
  }
  return { folder: `/${folder}`, service };
}

function matchesOnly(only, folder, name) {
  if (!only) return true;
  return folder === only.folder && (name === only.service || name.startsWith(`${only.service}__`));
}

/**
 * The household auth an old `secrets.infisical.householdAuth` overlay read,
 * fetched from its SOURCE project, as a tree planMigration takes: each
 * mapping key becomes a household service, its parsed mapping the fields.
 * Errors name the mapping and the reason, never a value.
 *
 * @param {{getSecretValue: Function}} client - for the source project
 * @param {Object<string, {path?: string, secret: string, format?: string}>} mappings
 * @param {string} [householdId='default']
 * @returns {Promise<{tree: object, errors: string[]}>}
 */
export async function readOverlayTree(client, mappings = {}, householdId = 'default') {
  const services = {};
  const errors = [];
  for (const [name, spec] of Object.entries(mappings)) {
    try {
      if (!spec?.secret) throw new Error('mapping has no secret name');
      const raw = await client.getSecretValue({ path: spec.path ?? '/', name: spec.secret });
      services[name] = parseSecretValue(raw, spec.format ?? 'yaml');
    } catch (err) {
      const reason = err?.name === 'SecretFormatError' || err?.name === 'InfisicalError' || err?.message === 'mapping has no secret name'
        ? err.message
        : (err?.name === 'YAMLException' ? 'yaml parse error' : (err?.name ?? 'Error'));
      errors.push(`${name}: ${reason}`);
    }
  }
  return { tree: { households: { [householdId]: services } }, errors };
}

/**
 * @param {{secrets: object, system: object, households: object, users: object}} tree - plain values (loadAuthTree)
 * @param {Record<string, Record<string, string>>} existing - folder -> { name: raw value } now in Infisical
 * @param {{overwrite?: boolean, only?: {folder: string, service: string}|null}} [opts]
 * @returns {{rows: Array<{folder: string, name: string, action: string}>, values: Map<string, string>, errors: string[]}}
 */
export function planMigration(tree, existing = {}, { overwrite = false, only = null } = {}) {
  const wanted = new Map(); // `${folder} ${name}` -> { folder, name, raw, action? }
  const errors = [];
  const put = (folder, service, fields) => {
    for (const [field, value] of Object.entries(fields ?? {})) {
      const name = service === null ? field : encodeName(service, field);
      wanted.set(`${folder} ${name}`, { folder, name, raw: encodeValue(value) });
    }
  };

  put('/system', null, tree.secrets);
  const system = structuredClone(tree.system ?? {});
  for (const [service, fields] of Object.entries(system)) if (!NEVER.has(service)) put('/system', service, fields);

  const conflicts = [];
  for (const [householdId, services] of Object.entries(tree.households ?? {})) {
    const folder = folderFor('household', { householdId });
    for (const [service, fields] of Object.entries(services)) {
      if (NEVER.has(service)) continue;
      if (service === 'google') {
        for (const [from, to] of Object.entries(GOOGLE_MOVES)) {
          if (!(from in fields)) continue;
          const have = system.google?.[to];
          if (have === undefined) put('/system', 'google', { [to]: fields[from] });
          else if (have !== fields[from]) conflicts.push({ folder: '/system', name: encodeName('google', to) });
        }
        continue;
      }
      if (DROP_HOUSEHOLD.has(service)) continue;
      put(folder, service, fields);
    }
  }

  const householdPayroll = tree.households?.default?.payroll ?? null;
  for (const [username, services] of Object.entries(tree.users ?? {})) {
    let folder;
    try {
      folder = folderFor('user', { username });
    } catch (err) {
      errors.push(err.message);
      continue;
    }
    for (const [service, fields] of Object.entries(services)) {
      if (NEVER.has(service) || DROP_USER.has(service)) continue;
      const merged = service === 'payroll' && householdPayroll ? { ...householdPayroll, ...fields } : fields;
      put(folder, service, merged);
    }
  }

  const values = new Map();
  const rows = [];
  for (const [key, w] of wanted) {
    if (!matchesOnly(only, w.folder, w.name)) continue;
    const have = existing[w.folder]?.[w.name];
    const differs = overwrite ? 'update' : 'skip:differs';
    const action = have === undefined ? 'create' : (hash(have) === hash(w.raw) ? 'same' : differs);
    rows.push({ folder: w.folder, name: w.name, action });
    values.set(key, w.raw);
  }
  for (const c of conflicts) {
    if (!matchesOnly(only, c.folder, c.name)) continue;
    const key = `${c.folder} ${c.name}`;
    const row = rows.find((r) => `${r.folder} ${r.name}` === key);
    if (row) row.action = 'skip:conflict';
    else rows.push({ ...c, action: 'skip:conflict' });
  }
  rows.sort((a, b) => (a.folder + a.name).localeCompare(b.folder + b.name));
  return { rows, values, errors };
}

/** Write every create/update row. */
export async function applyMigration(client, rows, values) {
  let written = 0;
  for (const row of rows) {
    if (row.action !== 'create' && row.action !== 'update') continue;
    await client.upsertSecret({ path: row.folder, name: row.name, value: values.get(`${row.folder} ${row.name}`) });
    written += 1;
  }
  return written;
}
