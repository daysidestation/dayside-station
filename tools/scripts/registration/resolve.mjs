import { createRequire } from 'node:module';
import { posix } from 'node:path';
import { PLACEHOLDER_DEBT } from './placeholder-debt.mjs';

// Resolve redirects with the same ranking as the browser, including static children.
const { matchRoutes } = createRequire(new URL('../../../frontend/package.json', import.meta.url))('react-router-dom');
const modes = new Set(['standalone', 'agenda', 'layout', 'fitness', 'remote']);
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const byOrder = (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) ||
  byId(a, b);

function claim(index, key, field, value = key) {
  if (!key.trim() || key.trim() !== key || ['__proto__', 'constructor', 'prototype'].includes(key))
    throw new Error(field + ' invalid key ' + value);
  if (index.has(key)) throw new Error(field + ' ' + value + ' conflicts with ' + index.get(key));
  index.set(key, field + ' ' + value);
}

function pattern(path, field) {
  if (path === '*') return '/*';
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.split('/').some(s => s === '..' || s === '.'))
    throw new Error(field + ' invalid path ' + path);
  return path.toLowerCase().replace(/\/+$/, '').replace(/\/*\*$/, '/*').replace(/\/:[\w-]+/g, '/:') || '/';
}

function validateRoutes(routes) {
  const paths = new Map(), redirects = new Map();
  const patterns = [];
  for (const {route, field} of routes) {
    const key = pattern(route.path, field + '.path');
    claim(paths, key, field + '.path', route.path);
    patterns.push({path: route.path, key});
  }
  for (const {route, field} of routes) {
    if (route.redirectTo === undefined) continue;
    pattern(route.redirectTo, field + '.redirectTo');
    const target = matchRoutes(patterns, route.redirectTo)?.[0].route;
    if (target) redirects.set(pattern(route.path, field), target.key);
  }
  for (const start of redirects.keys()) {
    const chain = new Set();
    let key = start;
    while (redirects.has(key)) {
      if (chain.has(key)) throw new Error('redirect cycle ' + [...chain].map(p => paths.get(p)).join(' -> '));
      chain.add(key);
      key = redirects.get(key);
    }
  }
}

// Keep shell references scoped to their owner and role. In particular a shell
// component cannot become a static icon import in the launcher bundle.
const shellFiles = {
  entry: ['Apps/LauncherApp.jsx', 'Apps/AdminApp.jsx'],
  icon: ['webcam', 'keycode', 'family-selector', 'glympse', 'websocket']
    .map(name => 'assets/app-icons/' + name + '.svg'),
  'launch.entry': ['Webcam', 'KeyTest', 'Glympse', 'WebSocket']
    .map(name => 'modules/AppContainer/Apps/' + name + '/' + name + '.jsx'),
  'widget.placeholder': ['modules/Weather/shapes.jsx'],
  'widget.entry': ['modules/Time/Time.jsx', 'modules/Weather/Weather.jsx', 'modules/Weather/WeatherForecast.jsx'],
};

export function shellTarget(path, file, role) {
  if (path === '__app_modules/learning/instruct/manifest.yaml' && role === 'entry'
      && file === '@shell/composition/instruct.jsx')
    return 'frontend/src/composition/instruct.jsx';
  if (path === '__app_modules/learning/instruct/manifest.yaml' && role === 'launch.entry'
      && file === '@shell/composition/callScreen.jsx')
    return 'frontend/src/composition/callScreen.jsx';
  if (path === '__app_modules/learning/instruct/manifest.yaml' && role === 'launch.placeholder'
      && file === '@shell/call-shape')
    return '__capabilities/calling/browser/shell-shape.mjs';
  if (path === '__app_modules/wellness/fitness/manifest.yaml' && role === 'entry'
      && file === '@shell/composition/fitnessStation.jsx')
    return 'frontend/src/composition/fitnessStation.jsx';
  if (path === '__app_modules/learning/school/manifest.yaml') {
    if (role === 'launch.entry' && file === '@shell/participants/LessonApp.jsx')
      return 'frontend/src/composition/participants/LessonApp.jsx';
    if (role === 'launch.participant' && file === '@shell/lesson-participant')
      return '__capabilities/learning/portable/participantConsumer.mjs';
  }
  if (path === '__app_modules/learning/piano/manifest.yaml' && role === 'widget.entry'
      && file === '@shell/screens/widgets/OwnedPiano.jsx')
    return 'frontend/src/composition/screens/widgets/OwnedPiano.jsx';
  if (path !== 'frontend/src/composition/manifest.yaml') return;
  if (role === 'launch.entry' && file === '@shell/household-identity')
    return '__capabilities/household-identity/browser/public.mjs';
  if (role === 'launch.placeholder' && file === '@shell/household-identity-shape')
    return '__capabilities/household-identity/browser/FamilySelectorShape.jsx';
  if (shellFiles[role]?.some(name => file === '@shell/' + name))
    return file.replace('@shell/', 'frontend/src/');
  if ((role === 'entry' && file === './screens/index.js') ||
      (['widget.entry', 'widget.placeholder'].includes(role) && /^\.\/screens\/widgets\/(ArtMode|MenuWidget|ScreenIdentity|TitleWindow|TitleWindowShape)\.jsx$/.test(file)))
    return posix.join(posix.dirname(path), file);
}

function resolveEntries(app, path, field, allowed) {
  function check(parent, key, name = key) {
    const entry = parent?.[key];
    if (!entry) return;
    const {file, exported} = entry;
    const local = file.startsWith('./');
    const adapter = shellTarget(path, file, name);
    if (path === 'frontend/src/composition/manifest.yaml' && local && !adapter)
      throw new Error(field + '.' + name + ' unapproved shell adapter ' + file);
    const target = adapter ?? (local ? posix.join(posix.dirname(path), file) : file);
    if ((!adapter && !local && file !== '@tabler/icons-react') || file.includes('\\') || file.split('/').includes('..') ||
        !allowed.get(target)?.includes(exported))
      throw new Error(field + '.' + name + ' unapproved entry ' + file + ' export ' + exported);
    parent[key] = {file: target, exported};
  }
  check(app, 'entry');
  check(app, 'icon');
  check(app.launch, 'entry', 'launch.entry');
  check(app.launch, 'participant', 'launch.participant');
  check(app.widget, 'entry', 'widget.entry');
  check(app.launch, 'placeholder', 'launch.placeholder');
  check(app.widget, 'placeholder', 'widget.placeholder');
}

const dataModes = new Set(['none', 'self', 'host', 'mixed']);

// Whatever waits for data declares where it comes from and the shape it holds
// meanwhile. The entries that did not when the rule began are listed in one file,
// and an entry that complies must leave the list.
function checkHydration(part, name, field, placeholderDebt) {
  const sources = part.dataSources ?? part.inputs ?? [];
  if (!dataModes.has(part.data)) throw new Error(field + '.data must be none, self, host or mixed');
  if (part.data === 'host' && part.inputs && !sources.length) throw new Error(field + '.data host needs a source');
  if (part.data === 'none' && sources.length) throw new Error(field + '.data none has sources');
  for (const key of part.waitsFor ?? []) if (!sources.includes(key)) throw new Error(field + '.waitsFor unknown source ' + key);
  // An applet inside the page bundle that names nothing to wait for draws its first screen at once.
  // One the applet container loads always needs a shape: its code arrives later than the launch.
  const immediate = part.appContainer === false && part.waitsFor?.length === 0;
  const missing = part.data !== 'none' && !part.placeholder && !immediate;
  if (missing && !placeholderDebt.has(name)) throw new Error(field + ' waits for data and declares no placeholder');
  if (!missing && placeholderDebt.has(name)) throw new Error(field + ' has left the debt: remove "' + name + '" from placeholder-debt.mjs');
}

function deriveCoverage(experiences, features, fields) {
  function lookup(id, field) {
    if (id === null) return;
    if (!features.has(id)) throw new Error(field + ' unresolved feature ' + id);
    return features.get(id);
  }
  const extras = new Map();
  for (const feature of features.values()) {
    extras.set(feature.id, feature.pages ?? []);
    feature.pages = [];
    feature.screenApps = [];
  }
  for (const app of experiences) {
    const field = fields.get(app.id);
    lookup(app.feature, field + '.feature');
    for (const [i, route] of (app.routes ?? []).entries()) {
      const id = route.feature === undefined ? app.feature : route.feature;
      const feature = lookup(id, field + '.routes[' + i + '].feature');
      if (!feature) continue;
      // Retain narrower prefixes on other features even when the parent is gated.
      const prefix = pattern(route.path, field).split(/\/[:*]/)[0] || '/';
      if (feature.pages.some(page => prefix === page || prefix.startsWith(page + '/'))) continue;
      feature.pages = feature.pages.filter(page => !page.startsWith(prefix + '/'));
      feature.pages.push(prefix);
    }
  }
  const launches = experiences.filter(app => app.launch?.appContainer);
  launches.sort((a, b) => a.launch.order - b.launch.order || byId(a, b));
  for (const app of launches) {
    features.get(app.feature)?.screenApps.push(app.launch.key, ...(app.launch.aliases ?? []));
  }
  for (const feature of features.values()) {
    feature.pages = [...new Set([...feature.pages, ...extras.get(feature.id)])];
  }
}

export function resolve(records, {reserved, exports: allowed, placeholderDebt = PLACEHOLDER_DEBT}) {
  const owners = new Map(), featureIds = new Map(), fields = new Map();
  const launches = new Map(), fitnessAliases = new Map(), widgets = new Map(), homes = new Map();
  const features = new Map(), experiences = [];
  const routes = reserved.map((route, i) => ({route, field:'reserved[' + i + ']'}));
  for (const {path, manifest} of records) claim(owners, manifest.owner, path + ' owner');
  for (const {path, manifest} of structuredClone(records)) {
    const owner = path + ' (' + manifest.owner + ')';
    for (const [i, feature] of manifest.features.entries()) {
      claim(featureIds, feature.id, owner + '.features[' + i + '].id');
      features.set(feature.id, feature);
    }
    for (const [i, app] of manifest.experiences.entries()) {
      const field = owner + '.experiences[' + i + ']';
      claim(fields, app.id, field + '.id');
      if (app.kind !== undefined && !['web','station'].includes(app.kind)) throw new Error(field + '.kind ' + app.kind);
      if (app.kind && !app.home) throw new Error(field + ' missing home');
      if (app.home !== undefined) {
        const home = pattern(app.home, field + '.home');
        claim(homes, home, field + '.home', app.home);
        if (!app.routes?.some(route => {
          const key = pattern(route.path, field + '.routes');
          return key === home || key === home + '/*';
        })) throw new Error(field + '.home missing route for ' + app.home);
      }
      for (const [j, route] of (app.routes ?? []).entries())
        routes.push({route, field: field + '.routes[' + j + ']'});
      if (app.launch) {
        claim(launches, app.launch.key, field + '.launch.key');
        // Bare Fitness aliases like bank are local to its module bridge.
        const local = !app.launch.appContainer && app.launch.modes.length === 1 && app.launch.modes[0] === 'fitness';
        const aliases = local ? fitnessAliases : launches;
        if (local) claim(aliases, app.launch.key, field + '.launch.key');
        for (const alias of app.launch.aliases ?? []) claim(aliases, alias, field + '.launch.aliases');
        for (const mode of app.launch.modes)
          if (!modes.has(mode)) throw new Error(field + '.launch.modes ' + mode);
      }
      if (app.widget) claim(widgets, app.widget.key, field + '.widget.key');
      for (const role of ['launch', 'widget']) if (app[role]) checkHydration(app[role], app.id + ' ' + role, field + '.' + role, placeholderDebt);
      resolveEntries(app, path, field, allowed);
      experiences.push(app);
    }
  }
  validateRoutes(routes);
  experiences.sort(byOrder);
  deriveCoverage(experiences, features, fields);
  return {experiences, features: [...features.values()].sort(byOrder)};
}
