import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileRegistrations } from '../../tools/scripts/registration/cli.mjs';
import { discoverFiles } from '../../tools/scripts/registration/read.mjs';
import { browser, portable } from '../../tools/scripts/registration/emit.mjs';
import { browserRouteSources, buildBrowserRouteInventory } from '../../frontend/scripts/browser-route-inventory.mjs';
import { inspectBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';
import { validBrowserEntry } from '#composition/access/browserEntryContract.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pathOf = file => relative(root, file);

export const browserInputs = [
  'scripts/access/check-browser-routes.mjs',
  'tools/scripts/owner-entry-policy.mjs',
  ...['cli', 'read', 'resolve', 'emit', 'routes', 'write'].map(name => 'tools/scripts/registration/' + name + '.mjs'),
  'frontend/scripts/browser-route-inventory.mjs',
  'frontend/vite.config.js',
  '__backend/src/5_composition/access/browserSurfaceInventory.mjs',
  '__app_modules/household/agenda/portable/agendaRoutes.mjs',
  '__app_modules/household/agenda/portable/AgendaContentId.mjs',
  '__app_modules/household/agenda/portable/OccurrenceId.mjs',
  '__app_modules/household/agenda/portable/errors.mjs',
  '__capabilities/screen-host/portable/appIds.mjs',
  '__capabilities/screen-host/portable/appDefinitions.mjs',
  'shared/registration/generated/catalog.mjs',
  // Action, scope and owner rules used by the local contract compiler.
  'shared/contracts/access.mjs',
  '__backend/src/0_system/config/apiContractLoader.mjs',
  '__backend/src/2_domains/access/value-objects/Membership.mjs',
  '__backend/src/2_domains/access/value-objects/ResourceRef.mjs',
  '__capabilities/iam/server/domain/contentRules.mjs',
  '__capabilities/iam/server/domain/harnessRoles.mjs',
  '__capabilities/iam/server/domain/permissionPatterns.mjs',
];

function readInventory(read) {
  let manifest;
  try {
    manifest = buildBrowserRouteInventory(browserRouteSources, (file, optional) => read(pathOf(file), optional));
  } catch (error) {
    // The reader identifies the failed input without carrying Babel's source excerpt.
    throw new Error(error.message.replace(root, ''));
  }
  const groups = [
    [browserRouteSources.sourceFile, manifest],
    [browserRouteSources.applicationRegistry, manifest.applications],
    ...manifest.nested.map((group, index) => [browserRouteSources.nested[index].sourceFile, group]),
  ];
  for (const [file, group] of groups) {
    if (group.opaque.length) throw new Error('Unsupported browser routes in ' + pathOf(group.opaque[0].sourceFile ?? file));
  }
  return manifest;
}

function report(operation, reason, owner = 'frontend') {
  const page = /^(?:(?:nested:)?\/|screen-app:|\*)[A-Za-z0-9_./:*-]*$/.test(operation) ? operation : 'browser entry';
  throw new Error(`${reason} ${page}. Check the route and ${owner}/api.contract.yml.`);
}

// IAM declares the Admin children directly. Their enclosing AuthGate supplies
// the classification, and their compiled actions remain IAM's own.
function matchesEntry(entry, mount, catalog, permissions) {
  if (entry.surfaceId !== mount.surfaceId) return false;
  if (entry.owner === '__capabilities/iam') {
    return mount.browserParent === '/admin/*' && entry.surfaceId === 'admin'
      && entry.access === 'protected' && ['admin.enter', 'explorer.view'].includes(entry.action)
      && !entry.variant && !entry.browserEntry;
  }
  const binding = catalog.legacySurface(entry);
  return validBrowserEntry(entry, { ...mount, observed: true, action: entry.action, registeredBinding: binding },
    permissions.get(entry.action), catalog.action(entry.action), binding);
}

const registrationOutputs = [browser + '/Routes.jsx', browser + '/launches.mjs', portable + '/catalog.mjs'];

function checkRegistrations(paths, read, entries, declarations) {
  const records = discoverFiles(paths, path => read(path));
  // Historical shells used direct JSX and a literal registry before the compiler.
  if (!records.length && !registrationOutputs.slice(0, 2).some(path => paths.includes(path))) return;
  for (const { manifest } of records) {
    for (const { routes = [] } of manifest.experiences) {
      for (const { path } of routes) {
        if (!entries.has(path)) report(path, 'Missing browser declaration for');
      }
    }
  }
  let expected;
  try {
    const shell = read(pathOf(browserRouteSources.sourceFile));
    const operations = declarations.find(owner => owner.owner === 'frontend')?.operations ?? [];
    expected = compileRegistrations(records, read, shell, operations);
  } catch {
    throw new Error('Cannot verify browser registrations. Check the owning manifest.yaml and frontend/api.contract.yml.');
  }
  for (const path of registrationOutputs) {
    if (read(path, true) !== expected.get(path)) {
      throw new Error('Registration output stale: ' + path + '. Run npm run registration:generate and commit the result.');
    }
  }
}

export function checkBrowserRoutes(paths, read, declarations, catalog, permissions) {
  const manifest = readInventory(read);
  const entries = new Map();
  for (const { owner, operations } of declarations) {
    for (const entry of operations.filter(row => row.channel === 'spa')) {
      if (entries.has(entry.operation)) report(entry.operation, 'Duplicate browser declaration for', owner);
      entries.set(entry.operation, { ...entry, owner });
    }
  }
  const { mounted, opaque } = inspectBrowserSurfaces(manifest, [...entries.values()], declarations);
  if (opaque.length) {
    throw new Error('Incomplete browser route inventory. Check frontend/src/main.jsx, frontend/src/Apps/AdminApp.jsx and frontend/api.contract.yml.');
  }
  const seen = new Set();
  for (const mount of mounted) {
    const { operation } = mount;
    if (seen.has(operation)) report(operation, 'Duplicate browser route');
    seen.add(operation);
    const entry = entries.get(operation);
    if (!entry) report(operation, 'Missing browser declaration for');
    if (!matchesEntry(entry, mount, catalog, permissions)) report(operation, 'Browser policy or renderer mismatch for', entry.owner);
  }
  for (const { operation, owner } of entries.values()) {
    if (!seen.has(operation)) report(operation, 'Stale browser declaration for', owner);
  }
  checkRegistrations(paths, read, entries, declarations);
}
