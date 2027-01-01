import { posix } from 'node:path';
import { load } from 'js-yaml';
import { parseExpression } from '@babel/parser';
import { isNodesEquivalent, traverseFast, type Node } from '@babel/types';
import { compileRegistrations } from '../../scripts/registration/cli.mjs';
import { backend, browser, fitnessOutput, portable, warning } from '../../scripts/registration/emit.mjs';
import { discoverFiles } from '../../scripts/registration/read.mjs';
import { needsPlaceholder, shellTarget } from '../../scripts/registration/resolve.mjs';
import type { Context, Finding, Outcome } from '../types.ts';
import { readOwnerEntries } from './capabilities.ts';
import { initializer, statements } from './pilot-source.ts';

const observedBehavior = 'tests/unit/registration/baseline.json';
const shellManifest = 'frontend/src/composition/manifest.yaml';
const shell = 'frontend/src/main.jsx';
const contract = 'frontend/api.contract.yml';
const switches = backend + '/features.mjs';
const repair = 'Correct the owner manifest, run npm run registration:generate and review the generated files.';

// Check the selected snapshot, including the host side of each manual binding.
// A matching owner name or an import in a comment cannot establish a mount.
function evidence(ctx: Context, file: string) {
  const imports = new Set<string>();
  const nodes: Node[] = [];
  const bindings = new Map<string, Node>();
  const displayed = new Set<string>();
  if (ctx.files.has(file)) for (const statement of statements(ctx, file)) traverseFast(statement, node => {
    nodes.push(node);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) bindings.set(node.id.name, node.init);
    if (node.type === 'JSXOpeningElement' && node.name.type === 'JSXIdentifier') displayed.add(node.name.name);
    const source = node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration'
      ? node.source : node.type === 'CallExpression' && node.callee.type === 'Import' ? node.arguments[0] : null;
    if (source?.type === 'StringLiteral' && source.value.startsWith('.')) imports.add(posix.join(posix.dirname(file), source.value));
  });
  return {
    imports, displayed,
    importsFrom(target: string, name: string) {
      return nodes.some(node => node.type === 'ImportDeclaration' && posix.join(posix.dirname(file), node.source.value) === target
        && node.specifiers.some(spec => spec.local.name === name && (spec.type === 'ImportDefaultSpecifier'
          || (spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier' && spec.imported.name === name))));
    },
    contains(expression: string, binding?: string) {
      const expected = parseExpression(expression, {plugins: ['jsx']});
      const value = binding && bindings.get(binding);
      return binding ? !!value && isNodesEquivalent(value, expected) : nodes.some(node => isNodesEquivalent(node, expected));
    },
    calls(name: string, argument?: string, binding?: string) {
      const expected = argument && parseExpression('({' + argument + '})');
      return nodes.some(node => node.type === 'CallExpression'
        && (!binding || bindings.get(binding) === node) && node.callee.type === 'Identifier' && node.callee.name === name
        && (!expected || (expected.type === 'ObjectExpression' && node.arguments[0]?.type === 'ObjectExpression'
          && node.arguments[0].properties.some(prop => isNodesEquivalent(prop, expected.properties[0])))));
    },
  };
}

const chess = '__app_modules/games/chess';
const recording = '__app_modules/wellness/recording';
const channels = '__app_modules/media/livestream/browser/kiosk.mjs';

function embeddedFiles(ctx: Context, subject: string, files: Set<string>) {
  const covered = new Set<string>();
  const root = subject + '/browser/';
  if (subject === chess) {
    const stage = evidence(ctx, 'frontend/src/composition/stageProviders.js');
    const tablet = evidence(ctx, 'frontend/src/composition/tablet/KidPage.jsx');
    const piano = evidence(ctx, '__app_modules/learning/piano/browser/PianoChessGame/PianoChessGame.jsx');
    if (!stage.importsFrom(root + 'stage.mjs', 'playChess') || !stage.contains("['games.chess', playChess]")
        || !tablet.importsFrom(root + 'live.mjs', 'ChessPartner') || !tablet.displayed.has('ChessPartner')
        || !piano.importsFrom(root + 'ChessBoard.jsx', 'ChessBoard') || !piano.displayed.has('ChessBoard')) return covered;
    for (const entry of ['stage.mjs', 'live.mjs', 'ChessBoard.jsx']) {
      if (!files.has(root + entry)) return new Set<string>();
      covered.add(root + entry);
    }
    // Follow only private implementation dependencies within this browser folder.
    for (const source of covered) for (const file of evidence(ctx, source).imports) {
      if (files.has(file) && !entryCandidate.test(file)) covered.add(file);
    }
  }
  if (subject === recording) {
    const assets = root + 'recording-display.mjs';
    const http = subject + '/server/composition-http.mjs';
    const display = evidence(ctx, http);
    const station = evidence(ctx, subject + '/server/composition-station.mjs');
    if (['recordingDisplayPage', 'recordingDisplayScript', 'recordingDisplayStyle'].every(name => display.importsFrom(assets, name))
        && station.importsFrom(http, 'createRecordingHttp') && station.calls('createRecordingHttp', undefined, 'http')
        && display.calls('createRecordingDisplayRouter', 'assets: {page: recordingDisplayPage, script: recordingDisplayScript, style: recordingDisplayStyle}')
        && station.calls('listenForRecordingDisplay', 'router: http.display')) covered.add(assets);
  }
  return covered;
}

const entryCandidate = /^(__app_modules\/[^/]+\/[^/]+)\/browser\/(?:[^/]*widget|kiosk|launch)\.[cm]?[jt]sx?$/i;

// A browser directory is evidence for review, not proof that a launch is missing.
function checkOwners(ctx: Context, out: Outcome) {
  const owners = new Map<string, Set<string>>();
  for (const file of ctx.files) {
    const owner = /^(__app_modules\/[^/]+\/[^/]+)\/browser\/.+\.[cm]?[jt]sx?$/.exec(file)?.[1];
    if (!owner || ctx.files.has(owner + '/manifest.yaml') || /\.(test|spec|stories)\./.test(file)) continue;
    if (!owners.has(owner)) owners.set(owner, new Set());
    owners.get(owner)!.add(file);
  }
  const embedded = new Map([
    ['__app_modules/household/agenda', 'embedded Admin views'],
    ['__app_modules/household/supervision', 'screen activity hooks'],
    ['__app_modules/media/art', 'embedded Admin library and shell-owned widget'],
  ]);
  for (const [subject, files] of owners) {
    if (embedded.has(subject)) {
      out.limits!.push(`${subject} has no standalone manifest (${embedded.get(subject)}).`);
      continue;
    }
    const covered = embeddedFiles(ctx, subject, files);
    const path = [...files].find(file => !covered.has(file));
    if (!path) {
      out.limits!.push(subject === chess ? 'Chess is embedded in the tablet, piano and call stage.'
        : 'Recording display assets are served by their separate listener.');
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
    const match = entryCandidate.exec(path);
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

type Page = {channel?: string; operation?: string; browserEntry?: {render?: string}};

function channelsMounted(ctx: Context, records: ReturnType<typeof discoverFiles>, operations: Page[]) {
  const owner = records.find(record => record.path === '__app_modules/media/livestream/manifest.yaml');
  if (!owner?.manifest.features.some((feature: {id: string; pages?: string[]}) =>
    feature.id === 'livestream' && feature.pages?.includes('/media/channels'))) return false;
  if (!operations.some(op => op.channel === 'spa' && op.operation === '/media/channels/*'
      && op.browserEntry?.render === 'SetupCheck>LiveStreamApp')) return false;
  const host = evidence(ctx, shell);
  return host.contains('() => import("../../__app_modules/media/livestream/browser/kiosk.mjs")', 'loadLiveStreamApp')
    && host.contains('React.lazy(loadLiveStreamApp)', 'LiveStreamApp')
    && host.contains('<Route path="/media/channels/*" element={<RouteActivity appId="channels"><LiveStreamApp /></RouteActivity>} />');
}

function checkArtifacts(ctx: Context, records: ReturnType<typeof discoverFiles>, experiences: Outcome, features: Outcome, mounted: Set<string>) {
  const publicEntries = readOwnerEntries(ctx);
  let path = contract;
  try {
    const operations = ctx.files.has(contract) ? (load(ctx.read(contract)) as {operations?: Page[]}).operations ?? [] : undefined;
    if (ctx.files.has(shell) && !operations) throw new Error(`Missing ${contract}`);
    path = shell;
    const main = ctx.files.has(shell) ? ctx.read(shell) : undefined;
    if (main && operations && ctx.files.has(channels) && channelsMounted(ctx, records, operations)) {
      mounted.add(channels);
      experiences.limits!.push('Channels uses a manual shell route backed by a feature page and SPA contract.');
    }
    const files = compileRegistrations(records, (target: string) => {
      path = target;
      if (!ctx.files.has(target)) throw new Error(`Missing registration entry ${target}`);
      return ctx.read(target);
    }, main, operations, {publicEntries});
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
      for (const role of ['widget', 'launch'] as const) {
        const part = app[role];
        if (!part || !needsPlaceholder(part) || part.placeholder) continue;
        const subject = app.id + ' ' + role;
        experiences.findings.push({subject, path, code: 'missing-placeholder',
          message: `${subject} waits for code or data without a placeholder.`,
          remedy: 'Export a loading shape, set placeholder.file and placeholder.exported and regenerate.'});
      }
    }
  }
  checkBindings(ctx, widgets, launches, experiences, features);
  checkArtifacts(ctx, records, experiences, features, mounted);
  checkEntryFiles(ctx, mounted, experiences);
  return [experiences, features];
}
