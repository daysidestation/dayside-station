import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';
import { lstatSync, readdirSync, realpathSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

const str = 'string', num = 'number', bool = 'boolean';
const strings = [str];
const nullable = type => ({ nullable: type });
const entry = { file: str, exported: str };
const presentation = { entry, requires: strings, optional: strings };
const launch = {
  ...presentation, key: str, order: num, 'browserOrder?': num, param: nullable({name: str, 'options?': str}),
  modes: strings, appContainer: bool, 'call?': bool, data: str, 'waitsFor?': strings, 'placeholder?': entry, 'participant?': entry, 'aliases?': strings,
};
const route = {path: str, 'redirectTo?': str, 'activityId?': str, 'feature?': nullable(str)};
const experience = {
  id: str, label: str, feature: nullable(str), 'description?': str, 'icon?': entry, 'order?': num,
  'home?': str, 'routes?': [route], 'kind?': str, 'entry?': entry, 'provides?': strings,
  'configuration?': str, 'stationOrder?': num, 'launch?': launch, 'widget?': {...presentation, key: str, inputs: strings, 'dataSources?': strings,
    data: str, 'waitsFor?': strings, 'placeholder?': entry},
};
const feature = {
  id: str, title: str, group: str, description: str, order: num, 'api?': strings,
  'pages?': strings, 'admin?': strings, 'jobs?': strings, 'services?': strings, 'usedBy?': strings, 'note?': str,
};
const manifest = {owner: str, experiences: [experience], features: [feature]};

export function parseManifest(source, path) {
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, {
    lineCounter, prettyErrors: false, strict: true, uniqueKeys: true, resolveKnownTags: false,
  });
  function fail(node, message) {
    const {line, col} = lineCounter.linePos(node?.range?.[0] ?? node?.pos?.[0] ?? 0);
    throw new SyntaxError(path + ':' + line + ':' + col + ' ' + message);
  }
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem) fail(problem, problem.message);

  function read(node, schema) {
    if (isAlias(node) || node?.tag) fail(node, 'Aliases and tags are forbidden');
    if (schema.nullable) return isScalar(node) && node.value === null ? null : read(node, schema.nullable);
    if (Array.isArray(schema)) {
      if (!isSeq(node)) fail(node, 'Expected an array');
      return node.items.map(element => read(element, schema[0]));
    }
    if (typeof schema === 'string') {
      if (!isScalar(node) || typeof node.value !== schema || (schema === num && !Number.isFinite(node.value)))
        fail(node, 'Expected ' + schema);
      return node.value;
    }
    if (!isMap(node)) fail(node, 'Expected a mapping');
    const result = {};
    for (const prop of node.items) {
      const key = read(prop.key, str);
      const field = Object.hasOwn(schema, key) && !key.endsWith('?') ? key : key + '?';
      if (!Object.hasOwn(schema, field)) fail(prop.key, 'Unknown field ' + key);
      result[key] = read(prop.value, schema[field]);
    }
    for (const key of Object.keys(schema)) {
      if (!key.endsWith('?') && !Object.hasOwn(result, key)) fail(node, 'Missing field ' + key);
    }
    return result;
  }
  return read(doc.contents, manifest);
}

const shellManifests = ['frontend/src/composition/manifest.yaml', '__backend/src/5_composition/manifest.yaml'];

// Git trees already provide the file names. Match the same owner positions
// as directory discovery, then use the same literal manifest reader.
export function discoverFiles(paths, read, checked) {
  const files = new Set(paths);
  const resolve = checked ?? (path => files.has(path) ? path : null);
  const candidates = new Set(shellManifests);
  for (const path of paths) {
    if (/^__app_modules\/[^/]+\/[^/]+\/manifest\.(yaml|yml|mjs)$/.test(path))
      candidates.add(path.replace(/\.(yml|mjs)$/, '.yaml'));
  }
  const records = [];
  for (const path of [...candidates].sort()) {
    for (const extension of ['mjs', 'yml']) {
      const alternate = path.replace(/yaml$/, extension);
      if (resolve(alternate)) {
        const display = checked ? name => name : JSON.stringify;
        throw new Error(display(alternate) + ' is unsupported, use only ' + display(path));
      }
    }
    const actual = resolve(path);
    if (!actual) continue;
    try {
      records.push({path, manifest: parseManifest(read(actual, path), path)});
    } catch (error) {
      if (checked) throw error;
      throw new Error('Cannot read browser registrations. Check ' + JSON.stringify(path));
    }
  }
  return records;
}

export function discover(root) {
  root = realpathSync(root);
  function checked(path) {
    if (!lstatSync(path, {throwIfNoEntry:false})) return null;
    const actual = realpathSync(path);
    const below = relative(root, actual);
    if (below === '..' || below.startsWith('..' + sep) || isAbsolute(below)) throw new Error(path + ' is outside the repository');
    return actual;
  }
  function directories(path) {
    const actual = checked(path);
    return actual ? readdirSync(actual, {withFileTypes:true}).filter(item => item.isDirectory()).map(item => item.name) : [];
  }
  const candidates = [];
  const modules = join(root, '__app_modules');
  for (const category of directories(modules)) {
    for (const app of directories(join(modules, category))) candidates.push('__app_modules/' + category + '/' + app + '/manifest.yaml');
  }
  return discoverFiles(candidates, (actual, path) => {
    if (!statSync(actual).isFile()) throw new Error(path + ' must be a regular file');
    return readFileSync(actual, 'utf8');
  }, path => checked(join(root, path)));
}
