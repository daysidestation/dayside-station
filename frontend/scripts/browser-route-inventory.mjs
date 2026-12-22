import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENDA_ADMIN_APP_ROUTES } from '../../__app_modules/household/agenda/portable/agendaRoutes.mjs';
import { parseSync, traverse } from '@babel/core';
import { SCREEN_APP_IDS } from '../../__capabilities/screen-host/portable/appIds.mjs';

const literal = node => node?.type === 'StringLiteral' ? node.value : null;
const parse = source => parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ['jsx'] } });

function repeatedPaths(node) {
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression'
      || node.callee.property.name !== 'map' || node.callee.object.type !== 'ArrayExpression') return null;
  const callback = node.arguments[0];
  const variable = callback?.params?.[0]?.name;
  const paths = node.callee.object.elements.map(literal);
  if (!variable || paths.some(path => path === null)) return null;
  return { variable, paths, body: callback.body };
}

// JSX spreads, duplicate attributes and dynamic gate props are material
// overrides. Resolve only literal reviewed settings, including omitted defaults.
function attributes(opening) {
  const result = new Map();
  for (const property of opening.attributes) {
    const name = property.type === 'JSXAttribute' && property.name.name;
    if (typeof name !== 'string' || result.has(name)) return null;
    result.set(name, property.value);
  }
  return result;
}

function booleanProp(props, name) {
  if (!props.has(name)) return false;
  const value = props.get(name);
  if (value === null) return true;
  return value.expression?.type === 'BooleanLiteral' ? value.expression.value : null;
}

function entryRender(element, bindings) {
  if (element?.type === 'CallExpression' && element.callee.name === 'developmentRoute') {
    const child = entryRender(element.arguments[0], bindings);
    return child && 'developmentRoute:' + child;
  }
  if (element?.type !== 'JSXElement') return null;
  const opening = element.openingElement;
  const name = opening.name.type === 'JSXIdentifier' ? opening.name.name
    : opening.name.type === 'JSXMemberExpression' ? opening.name.object.name + '.' + opening.name.property.name : null;
  if (name === 'AuthGate') {
    if (!bindings.get(opening)?.authGate) return null;
    const props = attributes(opening);
    if (!props || [...props.keys()].some(key => !['app', 'scopedOnly', 'LegacyBoundary'].includes(key))) return null;
    const app = literal(props.get('app'));
    const scopedOnly = booleanProp(props, 'scopedOnly');
    const boundary = props.get('LegacyBoundary')?.expression;
    const legacy = !props.has('LegacyBoundary') ? 'default'
      : boundary?.type === 'MemberExpression' && !boundary.computed && boundary.object.name === 'React'
        && boundary.property.name === 'Fragment' && bindings.get(opening)?.react ? 'React.Fragment' : null;
    const children = element.children.filter(child => child.type !== 'JSXText' || child.value.trim());
    const child = children.length === 1 ? entryRender(children[0], bindings) : null;
    return app && scopedOnly !== null && legacy && child
      ? `AuthGate:${app}:scopedOnly=${scopedOnly}:legacy=${legacy}:${child}` : null;
  }
  // RouteActivity reports which app is open and renders its children. It is not
  // an access boundary, so the entry is whatever it wraps.
  if (name === 'RouteActivity' && bindings.get(opening)?.routeActivity) {
    const props = attributes(opening);
    const children = element.children.filter(child => child.type !== 'JSXText' || child.value.trim());
    return props?.size === 1 && literal(props.get('appId')) && children.length === 1 ? entryRender(children[0], bindings) : null;
  }
  return name;
}

function routeOf(node, bindings) {
  const opening = node.type === 'JSXElement' ? node.openingElement : null;
  if (opening?.name?.name !== 'Route') return null;
  const props = attributes(opening);
  if (!props || [...props.keys()].some(key => !['key', 'path', 'element', 'index'].includes(key))) return { unresolved: true };
  if (!props.has('path')) return null;
  const path = props.get('path');
  if (!path) return { unresolved: true };
  const element = props.get('element')?.expression;
  return { path, render: entryRender(element, bindings), developmentOnly: element?.type === 'CallExpression' && element.callee.name === 'developmentRoute' };
}

const authGateModule = fileURLToPath(new URL('../src/modules/Auth/AuthGate.jsx', import.meta.url));
const activityModule = fileURLToPath(new URL('../../__capabilities/screen-host/browser/publishers.mjs', import.meta.url));
const setupModule = fileURLToPath(new URL('../src/modules/Auth/PublicAuthContext.jsx', import.meta.url));

function imported(path, name, sourceFile, expected, sourceLiteral, importedName = null) {
  const binding = path.scope.getBinding(name)?.path;
  const source = binding?.parent?.source?.value;
  const correctSource = sourceFile && expected ? typeof source === 'string' && resolve(dirname(sourceFile), source) === expected : source === sourceLiteral;
  return correctSource && (importedName === null ? binding?.isImportDefaultSpecifier()
    : binding?.isImportSpecifier() && binding.node.imported.name === importedName);
}

const agendaModule = fileURLToPath(new URL('../../__app_modules/household/agenda/portable/agendaRoutes.mjs', import.meta.url));

export function browserRoutesFromSource(source, sourceFile) {
  const parsed = parse(source);
  // Resolve only bindings from the known portable contract. Shadowed names stay opaque.
  const constants = new WeakMap();
  const bindings = new WeakMap();
  traverse(parsed, {
    JSXOpeningElement(path) {
      bindings.set(path.node, {
        authGate: imported(path, 'AuthGate', sourceFile, authGateModule, './modules/Auth/AuthGate.jsx'),
        setupCheck: imported(path, 'SetupCheck', sourceFile, setupModule, './modules/Auth/PublicAuthContext.jsx', 'SetupCheck'),
        react: imported(path, 'React', null, null, 'react'),
        routeActivity: imported(path, 'RouteActivity', sourceFile, activityModule, '../../__capabilities/screen-host/browser/publishers.mjs', 'RouteActivity'),
      });
    },
    MemberExpression(path) {
      if (!sourceFile) return;
      const { object, property, computed } = path.node;
      if (computed || object.type !== 'Identifier' || !Object.hasOwn(AGENDA_ADMIN_APP_ROUTES, property.name)) return;
      const binding = path.scope.getBinding(object.name)?.path;
      if (!binding?.isImportSpecifier() || binding.node.imported.name !== 'AGENDA_ADMIN_APP_ROUTES') return;
      if (resolve(dirname(sourceFile), binding.parent.source.value) === agendaModule) {
        constants.set(path.node, AGENDA_ADMIN_APP_ROUTES[property.name]);
      }
    },
  });
  const routes = [];
  const opaque = [];

  function read(node, repeated = null, setupChecked = false) {
    if (!node || typeof node !== 'object') return;
    const repeat = repeatedPaths(node);
    if (repeat) { read(repeat.body, repeat, setupChecked); return; }
    const route = routeOf(node, bindings);
    if (route?.unresolved) {
      opaque.push({ channel: 'spa', reason: 'dynamic_route_props' });
    } else if (route) {
      const direct = literal(route.path) ?? literal(route.path.expression) ?? constants.get(route.path.expression) ?? null;
      const paths = direct !== null ? [direct] : repeated && route.path.expression?.name === repeated.variable ? repeated.paths : null;
      if (paths) {
        if (!route.render) opaque.push({ channel: 'spa', reason: 'unresolved_route_entry' });
        const render = route.render && (setupChecked ? 'SetupCheck>' + route.render : route.render);
        for (const path of paths) routes.push({ path, developmentOnly: route.developmentOnly, render });
      } else {
        opaque.push({ channel: 'spa', reason: 'dynamic_route_path' });
      }
    }
    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      let checked = setupChecked;
      if (opening.name.name === 'SetupCheck') {
        const props = attributes(opening);
        const fallback = props?.get('fallback')?.expression;
        const safeFallback = !props?.has('fallback') || fallback?.type === 'JSXElement'
          && fallback.openingElement.name.name === 'RouteBootSurface'
          && fallback.openingElement.selfClosing && !fallback.openingElement.attributes.length;
        checked = Boolean(bindings.get(opening)?.setupCheck && props
          && [...props.keys()].every(name => name === 'fallback') && safeFallback);
        if (!checked) opaque.push({ channel: 'spa', reason: 'unresolved_setup_boundary' });
      }
      // Only JSX children are inside the boundary. In particular, the
      // SetupCheck fallback or an overridden children prop is outside it.
      for (const attribute of opening.attributes) read(attribute, repeated, false);
      for (const child of node.children) read(child, repeated, checked);
      return;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => read(child, repeated, setupChecked));
      else if (value?.type) read(value, repeated, setupChecked);
    }
  }

  read(parsed);
  return { schema: 'dayside-browser-routes/v1', routes, opaque };
}

export function screenApplicationsFromSource(source) {
  const exported = parse(source).program.body.filter(node => node.type === 'ExportNamedDeclaration');
  const registration = exported.flatMap(node => node.declaration?.declarations ?? [])
    .find(node => node.id?.name === 'APP_REGISTRY')?.init;
  const opaque = [];
  const ids = [];
  if (registration?.type !== 'ObjectExpression') return { ids, opaque: [{ reason: 'screen_app_inventory_unavailable' }] };
  for (const property of registration.properties) {
    const key = property.key;
    const id = literal(key) ?? (key?.type === 'Identifier' ? key.name : null);
    if (property.type !== 'ObjectProperty' || property.computed || !id || ids.includes(id)) {
      opaque.push({ reason: 'dynamic_screen_app' });
    } else {
      ids.push(id);
    }
  }
  return { ids, opaque };
}

export function browserRouteInventoryPlugin({ sourceFile, applicationRegistry, nested = [] }) {
  return {
    name: 'dayside-browser-route-inventory',
    apply: 'build',
    generateBundle() {
      const manifest = browserRoutesFromSource(readFileSync(sourceFile, 'utf8'), sourceFile);
      manifest.applications = screenApplicationsFromSource(readFileSync(applicationRegistry, 'utf8'));
      const { ids, opaque } = manifest.applications;
      if (ids.length !== SCREEN_APP_IDS.length || SCREEN_APP_IDS.some(id => !ids.includes(id))) {
        opaque.push({ reason: 'screen_app_inventory_unavailable' });
      }
      manifest.nested = nested.map(({ sourceFile, parent }) => {
        const inventory = browserRoutesFromSource(readFileSync(sourceFile, 'utf8'), sourceFile);
        return { parent, routes: inventory.routes, opaque: inventory.opaque };
      });
      this.emitFile({ type: 'asset', fileName: '.dayside-browser-routes.json', source: JSON.stringify(manifest) });
    },
  };
}
