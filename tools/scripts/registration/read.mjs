import { parse } from '@babel/parser';
import { lstatSync, readdirSync, realpathSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

const str = 'string', num = 'number', bool = 'boolean';
const strings = [str];
const nullable = type => ({ nullable: type });
const entry = { file: str, exported: str };
const presentation = { entry, requires: strings, optional: strings };
const launch = {
  ...presentation, key: str, order: num, 'browserOrder?': num, param: nullable({name: str, 'options?': str}),
  modes: strings, appContainer: bool, 'participant?': entry, 'aliases?': strings, 'stationPreview?': str,
};
const route = {path: str, 'redirectTo?': str, 'activityId?': str, 'feature?': nullable(str)};
const experience = {
  id: str, label: str, feature: nullable(str), 'description?': str, 'icon?': entry, 'order?': num,
  'home?': str, 'routes?': [route], 'kind?': str, 'entry?': entry, 'provides?': strings,
  'configuration?': str, 'launch?': launch, 'widget?': {...presentation, key: str, inputs: strings, 'dataSources?': strings},
};
const feature = {
  id: str, title: str, group: str, description: str, order: num, 'api?': strings,
  'pages?': strings, 'admin?': strings, 'jobs?': strings, 'services?': strings, 'usedBy?': strings, 'note?': str,
};
const manifest = {owner: str, experiences: [experience], features: [feature]};

export function parseManifest(source, path) {
  let program;
  try {
    program = parse(source, {sourceType: 'module'}).program;
  } catch (error) {
    throw new SyntaxError(path + ':' + error.loc?.line + ':' + ((error.loc?.column ?? 0) + 1) + ' ' + error.message);
  }
  function fail(node, message) {
    throw new SyntaxError(path + ':' + node.loc.start.line + ':' + (node.loc.start.column + 1) + ' ' + message);
  }
  function read(node, schema) {
    if (schema.nullable) return node.type === 'NullLiteral' ? null : read(node, schema.nullable);
    if (Array.isArray(schema)) {
      if (node.type !== 'ArrayExpression') fail(node, 'Expected an array');
      return node.elements.map(element => {
        if (!element) fail(node, 'Array holes are forbidden');
        return read(element, schema[0]);
      });
    }
    if (typeof schema === 'string') {
      const expected = {string:'StringLiteral', boolean:'BooleanLiteral', number:'NumericLiteral'}[schema];
      if (node.type !== expected || (schema === num && !Number.isFinite(node.value))) fail(node, 'Expected literal ' + schema);
      return node.value;
    }
    if (node.type !== 'ObjectExpression') fail(node, 'Expected a literal object');
    const result = {};
    for (const prop of node.properties) {
      if (prop.type !== 'ObjectProperty' || prop.computed || prop.shorthand ||
          !['Identifier', 'StringLiteral'].includes(prop.key.type)) fail(prop, 'Expected a plain property');
      const key = prop.key.name ?? prop.key.value;
      if (['__proto__', 'constructor', 'prototype'].includes(key) || Object.hasOwn(result, key)) fail(prop, 'Forbidden or duplicate key ' + key);
      const field = Object.hasOwn(schema, key) && !key.endsWith('?') ? key : key + '?';
      if (!Object.hasOwn(schema, field)) fail(prop, 'Unknown field ' + key);
      result[key] = read(prop.value, schema[field]);
    }
    for (const key of Object.keys(schema)) {
      if (!key.endsWith('?') && !Object.hasOwn(result, key)) fail(node, 'Missing field ' + key);
    }
    return result;
  }
  const [statement] = program.body;
  if (program.interpreter || program.directives.length || program.body.length !== 1 || statement.type !== 'ExportDefaultDeclaration')
    fail(program, 'Expected one default export');
  return read(statement.declaration, manifest);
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
  const candidates = ['frontend/src/composition/manifest.mjs', '__backend/src/5_composition/manifest.mjs'];
  const modules = join(root, '__app_modules');
  for (const category of directories(modules)) {
    for (const app of directories(join(modules, category))) candidates.push(join('__app_modules', category, app, 'manifest.mjs'));
  }
  const records = [];
  for (const path of candidates.sort()) {
    const actual = checked(join(root, path));
    if (actual) {
      if (!statSync(actual).isFile()) throw new Error(path + ' must be a regular file');
      records.push({path, manifest: parseManifest(readFileSync(actual, 'utf8'), path)});
    }
  }
  return records;
}
