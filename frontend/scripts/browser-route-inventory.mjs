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

function entryRender(element) {
  if (element?.type === 'CallExpression' && element.callee.name === 'developmentRoute') {
    const child = entryRender(element.arguments[0]);
    return child && 'developmentRoute:' + child;
  }
  if (element?.type !== 'JSXElement') return null;
  const opening = element.openingElement;
  const name = opening.name.type === 'JSXIdentifier' ? opening.name.name
    : opening.name.type === 'JSXMemberExpression' ? opening.name.object.name + '.' + opening.name.property.name : null;
  if (name === 'AuthGate') {
    const app = opening.attributes.find(attribute => attribute.name?.name === 'app')?.value;
    const child = element.children.find(node => node.type === 'JSXElement');
    return literal(app) && child ? name + ':' + literal(app) + ':' + entryRender(child) : null;
  }
  return name;
}

function routeOf(node) {
  const opening = node.type === 'JSXElement' ? node.openingElement : null;
  if (opening?.name?.name !== 'Route') return null;
  const attr = key => opening.attributes.find(attribute => attribute.name?.name === key)?.value;
  const path = attr('path');
  if (!path) return null;
  const element = attr('element')?.expression;
  return { path, render: entryRender(element), developmentOnly: element?.type === 'CallExpression' && element.callee.name === 'developmentRoute' };
}

const agendaModule = fileURLToPath(new URL('../../__app_modules/household/agenda/portable/agendaRoutes.mjs', import.meta.url));

export function browserRoutesFromSource(source, sourceFile) {
  const parsed = parse(source);
  // Resolve only bindings from the known portable contract. Shadowed names stay opaque.
  const constants = new WeakMap();
  if (sourceFile) traverse(parsed, {
    MemberExpression(path) {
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

  function read(node, repeated = null) {
    if (!node || typeof node !== 'object') return;
    const repeat = repeatedPaths(node);
    if (repeat) { read(repeat.body, repeat); return; }
    const route = routeOf(node);
    if (route) {
      const direct = literal(route.path) ?? literal(route.path.expression) ?? constants.get(route.path.expression) ?? null;
      const paths = direct !== null ? [direct] : repeated && route.path.expression?.name === repeated.variable ? repeated.paths : null;
      if (paths) {
        for (const path of paths) routes.push({ path, developmentOnly: route.developmentOnly, render: route.render });
      } else {
        opaque.push({ channel: 'spa', reason: 'dynamic_route_path' });
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => read(child, repeated));
      else if (value?.type) read(value, repeated);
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
