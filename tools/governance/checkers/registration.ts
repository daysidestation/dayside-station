import { posix } from 'node:path';
import { load } from 'js-yaml';
import { compileRegistrations } from '../../scripts/registration/cli.mjs';
import { backend, browser, fitnessOutput, portable, warning } from '../../scripts/registration/emit.mjs';
import { discoverFiles } from '../../scripts/registration/read.mjs';
import { shellTarget } from '../../scripts/registration/resolve.mjs';
import type { Context, Finding, Outcome } from '../types.ts';
import { readOwnerEntries } from './capabilities.ts';
import { initializer, statements, readPlaceholderDebt } from './pilot-source.ts';

const observedBehavior = 'tests/unit/registration/baseline.json';
const exceptions = 'tools/scripts/registration/placeholder-debt.mjs';
const shellManifest = 'frontend/src/composition/manifest.yaml';
const shell = 'frontend/src/main.jsx';
const contract = 'frontend/api.contract.yml';
const switches = backend + '/features.mjs';
const repair = 'Correct the owner manifest, run npm run registration:generate and review the generated files.';

// A browser directory is evidence for review, not proof that a launch is missing.
function checkOwners(ctx: Context, out: Outcome) {
  const owners = new Map<string, string>();
  for (const file of ctx.files) {
    const owner = /^(__app_modules\/[^/]+\/[^/]+)\/browser\/.+\.[cm]?[jt]sx?$/.exec(file)?.[1];
    if (!owner || owners.has(owner) || /\.(test|spec|stories)\./.test(file)) continue;
    owners.set(owner, file);
  }
  const embedded = new Map([
    ['__app_modules/household/agenda', 'embedded Admin views'],
    ['__app_modules/household/supervision', 'screen activity hooks'],
    ['__app_modules/media/art', 'embedded Admin library and shell-owned widget'],
  ]);
  for (const [subject, path] of owners) {
    if (ctx.files.has(subject + '/manifest.yaml')) continue;
    if (embedded.has(subject)) {
      out.limits!.push(`${subject} has no standalone manifest (${embedded.get(subject)}).`);
      continue;
    }
    out.findings.push({subject, path, code: 'browser-candidate', advisory: true,
      message: 'Browser code has no owner manifest.',
      remedy: 'Confirm whether this is embedded only. Register independently mounted experiences in the owner manifest.'});
  }
  if (ctx.files.has(shell) && !ctx.files.has(shellManifest)) out.findings.push({
    subject: shellManifest, path: shell, code: 'missing-shell',
    message: 'The frontend shell has no experience manifest.', remedy: `Restore ${shellManifest}.`,
  });
}

// Use the registration suite's observed keys as a second source. A manifest
// deletion followed by regeneration can leave both generated catalogs in sync.
function checkBindings(ctx: Context, widgets: Set<string>, launches: Set<string>, experiences: Outcome, features: Outcome) {
  if (!ctx.files.has(observedBehavior)) {
    if (ctx.files.has(shell)) throw new Error(`Missing registration observations in ${observedBehavior}`);
    return;
  }
  const observed = JSON.parse(ctx.read(observedBehavior));
  for (const {id} of observed.features) if (!features.discovered.includes(id)) features.discovered.push(id);
  for (const [keys, current, role] of [
    [observed.screenIds, launches, 'launch'],
    [observed.widgets.keys, widgets, 'widget'],
  ] as const) {
    for (const subject of keys) if (!current.has(subject)) experiences.findings.push({
      subject, path: observedBehavior, code: 'missing-binding', message: `Previously observed ${role} key is no longer declared.`,
      remedy: 'Preserve the key or verify the migration and update the registration observations.',
    });
  }
}

function checkEntryFiles(ctx: Context, mounted: Set<string>, out: Outcome) {
  for (const path of ctx.files) {
    const match = /^(__app_modules\/[^/]+\/[^/]+)\/browser\/(?:[^/]*widget|kiosk|launch)\.[cm]?[jt]sx?$/i.exec(path);
    if (!match || mounted.has(path) || !ctx.files.has(match[1] + '/manifest.yaml')) continue;
    out.findings.push({subject: path, path, code: 'entry-candidate', advisory: true,
      message: 'Possible browser entry outside the owner manifest.',
      remedy: 'Check manual mounts and shell adapters. Add a launch, widget or route declaration if independently mounted.'});
  }
}

// Read the data actually checked in for each runtime consumer. Recomputing these
// IDs from the input manifests would hide a missing or out-of-date artifact.
function emitted(ctx: Context, path: string, name: string, out: Outcome) {
  if (!ctx.files.has(path)) return [];
  try {
    const value = initializer(ctx, path, name);
    const literal = JSON.parse(ctx.read(path).slice(value.start!, value.end!));
    if (name === 'webApps' || name === 'FEATURES') {
      if (!Array.isArray(literal) || !literal.every(item => typeof item?.id === 'string')) throw new Error();
      return literal.map(item => item.id as string);
    }
    if (!literal || typeof literal !== 'object' || Array.isArray(literal)) throw new Error();
    return Object.keys(literal);
  } catch {
    out.findings.push({subject: name, path, code: 'invalid-output',
      message: `Cannot read generated ${name} identities.`, remedy: repair});
    return [];
  }
}

function checkArtifacts(ctx: Context, records: ReturnType<typeof discoverFiles>, experiences: Outcome, features: Outcome,
    placeholderDebt: Set<string>) {
  const publicEntries = readOwnerEntries(ctx);
  let path = contract;
  try {
    const operations = ctx.files.has(contract) ? (load(ctx.read(contract)) as {operations?: unknown[]}).operations ?? [] : undefined;
    if (ctx.files.has(shell) && !operations) throw new Error(`Missing ${contract}`);
    path = shell;
    const main = ctx.files.has(shell) ? ctx.read(shell) : undefined;
    const files = compileRegistrations(records, (target: string) => {
      path = target;
      if (!ctx.files.has(target)) throw new Error(`Missing registration entry ${target}`);
      return ctx.read(target);
    }, main, operations, {publicEntries, placeholderDebt});
    const stale = (file: string) => (file === switches ? features : experiences).findings.push({
      subject: file, path: file, code: 'generated-drift', message: 'Generated registration is missing, stale or unexpected.', remedy: repair,
    });
    for (const [file, source] of files) if (!ctx.files.has(file) || ctx.read(file) !== source) stale(file);
    for (const file of ctx.files) {
      if (file !== fitnessOutput && ![browser, backend, portable].includes(posix.dirname(file))) continue;
      if (!files.has(file) && ctx.read(file).startsWith(warning)) stale(file);
    }
  } catch (error) {
    const message = (error as Error).message;
    const record = records.find(({path}: {path: string}) => message.includes(path));
    if (record) path = record.path;
    else if (message.includes('SPA operation')) path = contract;
    const out = /unresolved feature|\.features\[/.test(message) ? features : experiences;
    out.findings.push({subject: path, path, code: 'registration-compile', message, remedy: repair});
    for (const result of [experiences, features]) result.limits!.push('Generated bytes could not be compared because registration failed.');
  }
}

export function check(ctx: Context): Outcome[] {
  const experiences: Outcome = {kind: 'experience', discovered: [], registered: [], findings: [], limits: [
    'Compares emitted experience IDs and inspects browser owners. Private components, runtime placement and visual fidelity require review.',
  ]};
  const features: Outcome = {kind: 'feature', discovered: [], registered: [], findings: [], limits: [
    'Compares switch IDs, route and experience references and emitted coverage. Intended API, job and service scope requires review.',
  ]};
  checkOwners(ctx, experiences);
  let records: ReturnType<typeof discoverFiles>;
  try {
    records = discoverFiles([...ctx.files], ctx.read, (path: string) => ctx.files.has(path) ? path : null);
  } catch (error) {
    const message = (error as Error).message;
    const path = message.match(/^.*?manifest\.(?:mjs|ya?ml)/)?.[0];
    if (!path) throw error;
    const issue: Finding = {subject: path, path, code: 'manifest', message,
      remedy: 'Provide one valid manifest.yaml with owner, experiences, features and data on every launch and widget.'};
    for (const out of [experiences, features]) out.findings.push(issue);
    return [experiences, features];
  }

  const observed = [
    ...emitted(ctx, browser + '/directory.mjs', 'webApps', experiences),
    ...emitted(ctx, portable + '/catalog.mjs', 'stationTypes', experiences),
    ...emitted(ctx, portable + '/catalog.mjs', 'capabilities', experiences),
  ];
  // A station can also have a launch or widget. It is still one experience.
  experiences.discovered = [...new Set(observed)].sort();
  features.discovered = emitted(ctx, switches, 'FEATURES', features);
  features.registered = records.flatMap(({manifest}) => manifest.features.map(({id}: {id:string}) => id));

  const widgets = new Set<string>(), launches = new Set<string>(), mounted = new Set<string>();
  const debt = new Set<string>(), waiting = new Set<string>();
  for (const subject of readPlaceholderDebt(ctx)) {
    if (debt.has(subject)) experiences.findings.push({subject, path: exceptions, code: 'duplicate-exception',
      message: 'Repeated placeholder exception.', remedy: 'Remove the duplicate role from the debt list.'});
    debt.add(subject);
  }
  for (const {path, manifest} of records) {
    for (const app of manifest.experiences) {
      experiences.registered.push(app.id);
      if (app.widget) widgets.add(app.widget.key);
      // Fitness also exposes local launches through the widget registry.
      if (app.launch?.appContainer) {
        launches.add(app.launch.key);
        for (const alias of app.launch.aliases ?? []) launches.add(alias);
      } else if (app.launch?.modes.includes('fitness')) widgets.add(app.launch.key);
      for (const [role, entry] of [
        ['entry', app.entry], ['widget.entry', app.widget?.entry], ['launch.entry', app.launch?.entry],
      ] as const) {
        if (!entry) continue;
        const adapter = shellTarget(path, entry.file, role);
        mounted.add(adapter ?? posix.join(posix.dirname(path), entry.file));
        if (adapter && ctx.files.has(adapter)) {
          for (const item of statements(ctx, adapter)) {
            if (item.type === 'ImportDeclaration' && item.source.value.startsWith('.'))
              mounted.add(posix.join(posix.dirname(adapter), item.source.value));
          }
        }
      }
      for (const id of [app.feature, ...(app.routes ?? []).map((route: {feature?: string | null}) => route.feature)]) {
        if (id == null) continue;
        if (!features.discovered.includes(id)) features.discovered.push(id);
        if (!features.registered.includes(id)) features.findings.push({subject: id, path, code: 'unresolved-feature',
          message: `${app.id} references an unknown feature ${id}.`, remedy: 'Use a registered feature ID or declare the switch at its owner.'});
      }
      // The compiler checks data, source names and exports. Account for *all*
      // missing roles independently, including deleted roles on the debt list.
      for (const role of ['widget', 'launch'] as const) {
        const part = app[role];
        if (!part || part.data === 'none' || part.placeholder ||
            (part.appContainer === false && part.waitsFor?.length === 0)) continue;
        const subject = app.id + ' ' + role;
        waiting.add(subject);
        const advisory = role === 'launch' && debt.has(subject);
        experiences.findings.push({subject, path, advisory, code: advisory ? 'legacy-placeholder' : 'missing-placeholder',
          message: `${subject} waits for data without a placeholder.`,
          remedy: 'Export a loading shape, set placeholder.file and placeholder.exported, remove any debt entry and regenerate.'});
      }
    }
  }
  for (const subject of debt) if (!waiting.has(subject)) experiences.findings.push({
    subject, path: exceptions, code: 'stale-exception', message: 'The exempt role was removed or no longer needs an exception.',
    remedy: 'Remove this role from the placeholder debt list.',
  });
  checkEntryFiles(ctx, mounted, experiences);
  checkBindings(ctx, widgets, launches, experiences, features);
  checkArtifacts(ctx, records, experiences, features, debt);
  return [experiences, features];
}
