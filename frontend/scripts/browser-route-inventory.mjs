import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENDA_ADMIN_APP_ROUTES } from '../../__app_modules/household/agenda/portable/agendaRoutes.mjs';
import { parseSync, traverse, types } from '@babel/core';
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
    if (!bindings.get(element)?.developmentRoute) return null;
    const child = entryRender(element.arguments[0], bindings);
    return child && 'developmentRoute:' + child;
  }
  if (element?.type !== 'JSXElement') return null;
  const opening = element.openingElement;
  const name = opening.name.type === 'JSXIdentifier' ? opening.name.name
    : opening.name.type === 'JSXMemberExpression' ? opening.name.object.name + '.' + opening.name.property.name : null;
  const binding = bindings.get(opening);
  if (!binding?.reviewed || (name === 'React.Suspense' && !binding.react)) return null;
  if (name === 'AuthGate') {
    if (!binding.authGate) return null;
    const props = attributes(opening);
    if (!props || [...props.keys()].some(key => !['app', 'scopedOnly', 'LegacyBoundary'].includes(key))) return null;
    const app = literal(props.get('app'));
    const scopedOnly = booleanProp(props, 'scopedOnly');
    const boundary = props.get('LegacyBoundary')?.expression;
    const legacy = !props.has('LegacyBoundary') ? 'default'
      : boundary?.type === 'MemberExpression' && !boundary.computed && boundary.object.name === 'React'
        && boundary.property.name === 'Fragment' && binding.react ? 'React.Fragment' : null;
    const children = element.children.filter(child => child.type !== 'JSXText' || child.value.trim());
    const child = children.length === 1 ? entryRender(children[0], bindings) : null;
    return app && scopedOnly !== null && legacy && child
      ? `AuthGate:${app}:scopedOnly=${scopedOnly}:legacy=${legacy}:${child}` : null;
  }
  // A legacy redirect and the page it wraps are both part of the reviewed entry.
  if (name === 'LegacyAccessRoute') {
    const props = attributes(opening);
    const children = childrenOf(element);
    const child = props?.size === 0 && children.length === 1 ? entryRender(children[0], bindings) : null;
    return child && name + '>' + child;
  }
  // RouteActivity reports the open app without changing the access boundary.
  if (name === 'RouteActivity') {
    if (!binding.routeActivity) return null;
    const props = attributes(opening);
    const children = element.children.filter(child => child.type !== 'JSXText' || child.value.trim());
    return props?.size === 1 && literal(props.get('appId')) && children.length === 1 ? entryRender(children[0], bindings) : null;
  }
  return name;
}

function routeOf(node, bindings) {
  const opening = node.type === 'JSXElement' ? node.openingElement : null;
  const route = bindings.get(opening)?.route;
  if (!route) return null;
  if (route === 'unsupported') return { unresolved: true };
  const props = attributes(opening);
  if (!props || [...props.keys()].some(key => !['key', 'path', 'element', 'index'].includes(key))) return { unresolved: true };
  if (!props.has('path')) return null;
  const path = props.get('path');
  if (!path) return { unresolved: true };
  const element = props.get('element')?.expression;
  return { path, render: entryRender(element, bindings), developmentOnly: element?.type === 'CallExpression' && element.callee.name === 'developmentRoute' };
}

const setupModule = fileURLToPath(new URL('../src/modules/Auth/PublicAuthContext.jsx', import.meta.url));
const authGateModule = fileURLToPath(new URL('../src/modules/Auth/AuthGate.jsx', import.meta.url));
const activityModule = fileURLToPath(new URL('../../__capabilities/screen-host/browser/publishers.mjs', import.meta.url));
const phoneModule = fileURLToPath(new URL('../src/modules/Auth/PhoneServiceAuth.jsx', import.meta.url));
const socketModule = fileURLToPath(new URL('../src/contexts/WebSocketContext.jsx', import.meta.url));
const redirectsModule = fileURLToPath(new URL('../src/routeRedirects.jsx', import.meta.url));

function imported(path, name, sourceFile, expected, sourceLiteral, importedName = null) {
  const binding = path.scope.getBinding(name)?.path;
  const source = binding?.parent?.source?.value;
  const correctSource = sourceFile && expected ? typeof source === 'string' && resolve(dirname(sourceFile), source) === expected : source === sourceLiteral;
  return correctSource && (importedName === null ? binding?.isImportDefaultSpecifier()
    : binding?.isImportSpecifier() && binding.node.imported.name === importedName);
}

function routerModule(binding) {
  return ['react-router-dom', 'react-router'].includes(binding?.parent?.source?.value);
}

function aliasesRoute(binding, seen = new Set()) {
  if (!binding || seen.has(binding)) return false;
  if (binding.isImportSpecifier()) {
    return routerModule(binding) && (binding.node.imported.name ?? binding.node.imported.value) === 'Route';
  }
  if (!binding.isVariableDeclarator() || !binding.get('id').isIdentifier()) return false;
  seen.add(binding);
  const init = binding.node.init;
  if (init?.type === 'Identifier') return aliasesRoute(binding.scope.getBinding(init.name)?.path, seen);
  return init?.type === 'MemberExpression' && init.object.type === 'Identifier'
    && (init.computed ? literal(init.property) : init.property.name) === 'Route'
    && routerModule(binding.scope.getBinding(init.object.name)?.path);
}

function routerBinding(path) {
  const tag = path.node.name;
  const name = tag.type === 'JSXIdentifier' ? tag.name : tag.object?.name;
  const binding = path.scope.getBinding(name)?.path;
  if (tag.type === 'JSXMemberExpression') {
    return routerModule(binding) && tag.property.name === 'Route' ? 'unsupported' : null;
  }
  if (aliasesRoute(binding)) {
    return name === 'Route' && binding.isImportSpecifier() ? 'route' : 'unsupported';
  }
  if (name !== 'Route') return null;
  // The isolated JSX snippets omit the router import.
  return binding ? 'unsupported' : 'route';
}

function localInitializer(path, name) {
  const binding = path.scope.getBinding(name);
  if (binding?.scope.path.isProgram() && binding.constant && binding.path.isVariableDeclarator()) {
    return binding.path.node.init;
  }
  return null;
}

function reviewedDevelopmentRoute(path) {
  const init = localInitializer(path, 'developmentRoute');
  if (init?.type !== 'ArrowFunctionExpression' || init.body.type !== 'ConditionalExpression') return false;
  const { test, consequent, alternate } = init.body;
  const env = test.object;
  return test.type === 'MemberExpression' && !test.computed && test.property.name === 'DEV'
    && env?.type === 'MemberExpression' && !env.computed && env.property.name === 'env'
    && env.object.type === 'MetaProperty' && env.object.meta.name === 'import' && env.object.property.name === 'meta'
    && init.params[0]?.type === 'Identifier' && consequent.name === init.params[0].name
    && alternate.openingElement?.name.name === 'Blank';
}

function reviewedLoader(path, name, sourceFile, expectedSource) {
  const lazy = localInitializer(path, name);
  if (lazy?.type !== 'CallExpression' || lazy.callee.type !== 'MemberExpression'
      || lazy.callee.computed || lazy.callee.object.name !== 'React' || lazy.callee.property.name !== 'lazy'
      || lazy.arguments.length !== 1) return false;
  // Resolve the loader where React.lazy is declared, outside the JSX scope.
  const declaration = path.scope.getBinding(name).path;
  if (!imported(declaration, 'React', null, null, 'react')) return false;
  const argument = lazy.arguments[0];
  const loader = argument.type === 'Identifier' ? localInitializer(declaration, argument.name) : argument;
  if (loader?.type !== 'ArrowFunctionExpression' || loader.params.length) return false;
  const load = loader.body;
  const target = load.type === 'ImportExpression' ? literal(load.source) : literal(load.arguments?.[0]);
  if (load.type !== 'ImportExpression' && (load.callee?.type !== 'Import' || load.arguments.length !== 1)) return false;
  return Boolean(target && /^\.\.?\//.test(target) && resolve(dirname(sourceFile), target) === expectedSource);
}

const adminImports = new Map([
  ['LegacyAccessRoute', 'Access/LegacyAccessRoute.jsx'],
  ['AccessSettings', 'Household/AccessSettings.jsx'],
  ['NfcTags', 'Household/NfcTags.jsx'],
  ['ApiExplorer', 'Explorer/ApiExplorer.jsx'],
]);

function reviewedRenderer(path, sourceFile, adminSource) {
  const name = path.node.name.name;
  if (adminImports.has(name)) {
    const module = adminImports.get(name);
    return imported(path, name, sourceFile, fileURLToPath(new URL('../src/modules/Admin/' + module, import.meta.url)),
      '../modules/Admin/' + module);
  }
  if (name === 'AdminApp') return reviewedLoader(path, name, sourceFile ?? browserRouteSources.sourceFile, adminSource);
  if (name === 'PhoneServiceAuth') {
    return imported(path, name, sourceFile, phoneModule, './modules/Auth/PhoneServiceAuth.jsx');
  }
  if (name === 'WebSocketProvider') {
    return imported(path, name, sourceFile, socketModule, './contexts/WebSocketContext.jsx', name);
  }
  if (name === 'Navigate') return imported(path, name, null, null, 'react-router-dom', name);
  if (['MediaRedirect', 'OfficeRedirect', 'TVRedirect', 'SchoolDeepLinkRedirect', 'TeacherNextRedirect'].includes(name)) {
    return imported(path, name, sourceFile, redirectsModule, './routeRedirects.jsx', name);
  }
  if (name === 'AppDirectRoute' || name === 'TeacherConsoleRoute') {
    return localInitializer(path, name)?.type === 'ArrowFunctionExpression';
  }
  return true;
}

const agendaModule = fileURLToPath(new URL('../../__app_modules/household/agenda/portable/agendaRoutes.mjs', import.meta.url));

const factories = ['registeredRoutes', 'registeredStationRoutes'];
const generatedImport = './composition/generated/Routes.jsx';
const childrenOf = element => element.children.filter(child => child.type !== 'JSXText' || child.value.trim());
const routerImport = (path, name) => imported(path, name, null, null, 'react-router-dom', name);

// The pairing page is the only conditional branch on the path to render.
// Match the shell's bootstrap expressions structurally, ignoring formatting.
const [pairingDeclaration, renderTarget, startup] = parse(String.raw`
  const pairing = /^\/pair\/*$/i.test(window.location.pathname);
  ReactDOM.createRoot(document.getElementById('root')).render;
  if (station) void station.then(mount); else mount();
`).program.body;

function shellMount(setup) {
  let router = setup;
  while (router.node.openingElement?.name.name !== 'BrowserRouter') {
    if (router.listKey !== 'children' || !router.parentPath.isJSXElement()) return false;
    router = router.parentPath;
  }
  const branch = router.parentPath;
  const expression = branch.parentPath;
  const pairing = router.scope.getBinding('pairing');
  if (!routerImport(router, 'BrowserRouter') || !branch.isConditionalExpression()
      || router.key !== 'alternate' || !branch.get('test').isIdentifier({name:'pairing'})
      || !pairing?.scope.path.isProgram() || !types.isNodesEquivalent(pairing.path.parent, pairingDeclaration)
      || !expression.isJSXExpressionContainer() || expression.listKey !== 'children') return false;

  const provider = expression.parentPath;
  const render = provider.parentPath;
  const mount = router.scope.getBinding('mount');
  return provider.node.openingElement?.name.name === 'MantineProvider'
    && render.isCallExpression() && render.node.arguments.length === 1
    && types.isNodesEquivalent(render.node.callee, renderTarget.expression)
    && imported(render, 'ReactDOM', null, null, 'react-dom/client')
    && mount?.scope.path.isProgram() && mount.constant && mount.path.isVariableDeclarator()
    && mount.path.get('init').isArrowFunctionExpression() && mount.path.node.init.body === render.node
    && mount.scope.path.node.body.some(statement => types.isNodesEquivalent(statement, startup));
}

function mountedUnderRoutes(path, name) {
  const expression = path.parentPath;
  if (!expression.isJSXExpressionContainer() || expression.listKey !== 'children') return null;
  let parent = expression.parentPath;
  if (name === 'registeredRoutes') {
    const opening = parent.node.openingElement;
    if (opening?.name.name !== 'Route' || !routerImport(parent, 'Route')) return null;
    const props = attributes(opening);
    const viewport = props?.get('element')?.expression?.openingElement;
    const binding = parent.scope.getBinding('BrowserAppViewport');
    if (!binding?.scope.path.isProgram() || !binding.path.isFunctionDeclaration() || !binding.constant
        || props?.size !== 1 || viewport?.name.name !== 'BrowserAppViewport'
        || !viewport.selfClosing || viewport.attributes.length) return null;
    parent = parent.parentPath;
  }
  if (parent.node.openingElement?.name.name !== 'Routes' || !routerImport(parent, 'Routes')
      || parent.node.openingElement.attributes.length) return null;
  // Disallow conditional expressions, callbacks and prop values between the
  // actual Routes tree and its SetupCheck. The main walk verifies SetupCheck.
  for (let p = parent; p.listKey === 'children'; p = p.parentPath) {
    if (p.parentPath.node.openingElement?.name.name === 'SetupCheck') return shellMount(p.parentPath) ? parent.node : null;
    if (!p.parentPath.isJSXElement()) break;
  }
  return null;
}

function validAdapter(path, name, sourceFile) {
  if (!name) return false;
  const binding = path.scope.getBinding(name);
  if (!binding?.scope.path.isProgram() || !binding.constant) return false;
  if (name === 'SchoolDeepLinkRedirect')
    return imported(path, name, null, null, './routeRedirects.jsx', name);
  if (['StationEntry', 'ScreenRoute'].includes(name)) return binding.path.isFunctionDeclaration();
  if (name === 'InstructApp') {
    return reviewedLoader(path, name, sourceFile, resolve(dirname(sourceFile), 'composition/instruct.jsx'));
  }
  return name === 'PersonalSessions' && binding.path.isVariableDeclarator();
}

function shorthand(node) {
  return node?.properties?.map(prop => prop.type === 'ObjectProperty' && prop.shorthand
    && !prop.computed && prop.value.type === 'Identifier' ? prop.value.name : null);
}

// Read only literal fragment returns. Never search for arbitrary JSX inside a
// factory body, since a dead branch could then stand in for a missing gate.
function inspectFactories(source, mounts, sourceFile, adminSource) {
  const parsed = parse(source);
  const results = new Map();
  const bindings = new WeakMap();
  const components = new Set();
  for (const node of parsed.program.body) {
    if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration') continue;
    const declaration = node.declarations?.[0];
    const lazy = declaration?.init;
    const loader = lazy?.arguments?.[0];
    const body = loader?.body;
    const load = body?.callee?.type === 'Import' ? body : body?.callee?.object;
    if (body !== load) {
      const select = body?.arguments?.[0];
      const field = select?.body?.properties?.[0];
      if (body?.callee?.computed !== false || body.callee.property.name !== 'then' || body.arguments.length !== 1
          || select?.type !== 'ArrowFunctionExpression' || select.params.length !== 1 || select.params[0].name !== 'm'
          || select.body.type !== 'ObjectExpression' || select.body.properties.length !== 1
          || field?.key?.name !== 'default' || field.computed || field.value?.object?.name !== 'm'
          || !field.value.computed || !literal(field.value.property)) return null;
    }
    if (node.kind !== 'const' || node.declarations.length !== 1 || declaration.id.type !== 'Identifier'
        || lazy?.callee?.object?.name !== 'React' || lazy.callee.computed || lazy.callee.property.name !== 'lazy'
        || lazy.arguments.length !== 1 || loader?.type !== 'ArrowFunctionExpression' || loader.params.length
        || load?.callee?.type !== 'Import' || load.arguments.length !== 1 || !literal(load.arguments[0])) return null;
    // The nested inventory is valid only for the exact Admin module, using
    // its default export. A named-export selector can change the parent.
    if (declaration.id.name === 'AdminApp' && body !== load) return null;
    components.add(declaration.id.name);
  }
  traverse(parsed, {
    JSXOpeningElement(path) {
      bindings.set(path.node, {
        // The shell checks adapter bindings at the call site. Generated gates
        // have their own relative imports, including in a relocated source tree.
        reviewed: path.node.name.name !== 'AdminApp' || reviewedLoader(path, 'AdminApp', sourceFile, adminSource),
        authGate: imported(path, 'AuthGate', null, null, '../../modules/Auth/AuthGate.jsx'),
        react: imported(path, 'React', null, null, 'react'),
        routeActivity: imported(path, 'RouteActivity', null, null,
          '../../../../__capabilities/screen-host/browser/publishers.mjs', 'RouteActivity'),
        phone: imported(path, 'PhoneServiceAuth', null, null, '../../modules/Auth/PhoneServiceAuth.jsx'),
        navigate: routerImport(path, 'Navigate'),
        route: routerImport(path, 'Route'),
      });
    },
  });

  function validEntry(node, adapters, allowGate = true, allowActivity = true) {
    if (node?.type !== 'JSXElement') return false;
    const opening = node.openingElement;
    const name = opening.name.name;
    const bound = bindings.get(opening);
    const props = attributes(opening);
    if (!props || !bound.react) return false;
    const children = childrenOf(node);
    if (name === 'AuthGate' || name === 'PhoneServiceAuth') {
      const gate = name === 'AuthGate' ? bound.authGate : bound.phone && !props.size;
      return allowGate && gate && children.length === 1 && validEntry(children[0], adapters, false);
    }
    if (name === 'RouteActivity') return allowActivity && bound.routeActivity && props.size === 1
      && literal(props.get('appId')) && children.length === 1 && validEntry(children[0], adapters, false, false);
    if (!opening.selfClosing) return false;
    if (name === 'Navigate') return allowGate && bound.navigate && props.size === 2
      && literal(props.get('to')) && booleanProp(props, 'replace') === true;
    return !props.size && (components.has(name) || adapters.includes(name));
  }

  for (const node of parsed.program.body.filter(n => n.type === 'ExportNamedDeclaration')) {
    const fn = node.declaration;
    const name = fn?.id?.name;
    const mount = mounts.get(name);
    if (!mount || results.has(name) || fn.type !== 'FunctionDeclaration' || fn.async || fn.generator
        || fn.params.length !== 1 || fn.params[0].type !== 'ObjectPattern') return null;
    const adapters = shorthand(fn.params[0]);
    if (adapters.some(key => !key || components.has(key)) || adapters.join() !== mount.adapters.join()) return null;
    const [statement] = fn.body.body;
    if (fn.body.body.length !== 1 || statement.type !== 'ReturnStatement'
        || statement.argument?.type !== 'JSXFragment') return null;
    const rows = [];
    for (const child of childrenOf(statement.argument)) {
      const opening = child.openingElement;
      if (!opening?.selfClosing || !bindings.get(opening)?.route) return null;
      const props = attributes(opening);
      const route = routeOf(child, bindings);
      if (!route?.render || !literal(route.path) || props.size !== 2
          || !validEntry(props.get('element')?.expression, adapters)) return null;
      rows.push({path: literal(route.path), developmentOnly: false, render: 'SetupCheck>' + route.render});
    }
    results.set(name, rows);
  }
  return results.size === factories.length ? results : null;
}

function readLocalFile(file, optional) {
  if (optional && !existsSync(file)) return undefined;
  return readFileSync(file, 'utf8');
}

class BrowserSourceError extends Error {}

function parseFile(read, file, parseSource, optional = false) {
  try {
    const source = read(file, optional);
    if (source === undefined && optional) return undefined;
    if (typeof source !== 'string') throw new Error();
    return parseSource(source, file);
  } catch (error) {
    // Preserve the innermost filename, without carrying Babel's source excerpt.
    if (error instanceof BrowserSourceError) throw error;
    throw new BrowserSourceError('Cannot read browser routes in ' + file);
  }
}

export function browserRoutesFromSource(source, sourceFile, nested = browserRouteSources.nested, readSource = readLocalFile) {
  const parsed = parse(source);
  const adminSource = nested.find(group => group.parent === '/admin/*')?.sourceFile;
  // Resolve only bindings from the known portable contract. Shadowed names stay opaque.
  const constants = new WeakMap();
  const shell = sourceFile && resolve(sourceFile).endsWith('/main.jsx') ? dirname(resolve(sourceFile)) : null;
  const generatedFile = resolve(shell ?? dirname(browserRouteSources.sourceFile), 'composition/generated/Routes.jsx');
  const mounts = new Map();
  const opaque = [];
  const reject = reason => opaque.push({channel:'spa', reason});
  let expected = false;
  const bindings = new WeakMap();
  traverse(parsed, {
    ImportDeclaration(path) {
      if (path.node.source.value !== generatedImport) return;
      expected = true;
      for (const specifier of path.node.specifiers) {
        const name = specifier.local.name;
        if (!factories.includes(name) || specifier.imported?.name !== name
            || path.scope.getBinding(name)?.referencePaths.length !== 1) reject('invalid_route_import');
      }
    },
    CallExpression(path) {
      const name = path.node.callee.name;
      if (name === 'developmentRoute') bindings.set(path.node, { developmentRoute: reviewedDevelopmentRoute(path) });
      if (!factories.includes(name)) return;
      expected = true;
      const parent = mountedUnderRoutes(path, name);
      const [args] = path.node.arguments;
      const adapters = shorthand(args);
      if (!parent || !imported(path, name, null, null, generatedImport, name)
          || mounts.has(name) || path.node.arguments.length !== 1 || args?.type !== 'ObjectExpression'
          || adapters.some(key => !validAdapter(path, key, sourceFile ?? browserRouteSources.sourceFile))) {
        reject('invalid_route_mount');
      } else mounts.set(name, {call:path.node, adapters, parent});
    },
    JSXOpeningElement(path) {
      bindings.set(path.node, {
        route: routerBinding(path),
        reviewed: reviewedRenderer(path, sourceFile, adminSource),
        authGate: imported(path, 'AuthGate', sourceFile, shell ? resolve(shell, 'modules/Auth/AuthGate.jsx') : authGateModule, './modules/Auth/AuthGate.jsx'),
        setupCheck: imported(path, 'SetupCheck', sourceFile, shell ? resolve(shell, 'modules/Auth/PublicAuthContext.jsx') : setupModule, './modules/Auth/PublicAuthContext.jsx', 'SetupCheck'),
        react: imported(path, 'React', null, null, 'react'),
        routeActivity: imported(path, 'RouteActivity', sourceFile, shell ? resolve(shell, '../../__capabilities/screen-host/browser/publishers.mjs') : activityModule, '../../__capabilities/screen-host/browser/publishers.mjs', 'RouteActivity'),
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
  const fragments = new Map();
  // A direct shell can omit the fragment only if the same source tree has no generated routes.
  if (expected || shell) {
    const parents = new Set([...mounts.values()].map(m => m.parent));
    const generated = parseFile(readSource, generatedFile, text =>
      mounts.size === factories.length && parents.size === 1 && inspectFactories(text, mounts, generatedFile, adminSource), !expected);
    if (generated) {
      for (const [name, rows] of generated) fragments.set(mounts.get(name).call, rows);
    } else if (generated !== undefined) {
      opaque.push({ channel: 'spa', reason: 'unresolved_registered_routes', sourceFile: generatedFile });
    }
  }

  function read(node, repeated = null, setupChecked = false) {
    if (!node || typeof node !== 'object') return;
    if (fragments.has(node)) {
      if (!setupChecked) reject('unchecked_registered_routes');
      else routes.push(...fragments.get(node));
      return;
    }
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

function validScreenLookup(ast) {
  const source = '../../../__capabilities/screen-host/portable/appIds.mjs';
  let references = 0;
  let reviewed = true;
  traverse(ast, {
    ReferencedIdentifier(path) {
      if (path.node.name !== 'SCREEN_APP_IDS') return;
      const owner = path.getFunctionParent();
      if (owner?.isFunctionDeclaration() && owner.node.id?.name === 'getApp'
          && owner.parentPath.isExportNamedDeclaration()) references++;
      reviewed &&= imported(path, 'SCREEN_APP_IDS', null, null, source, 'SCREEN_APP_IDS');
    },
  });
  return reviewed && references === 1;
}

export function screenApplicationsFromSource(source, file, readSource = readLocalFile, expectedIds) {
  const ast = parse(source);
  function registration(tree, name) {
    return tree.program.body.filter(node => node.type === 'ExportNamedDeclaration')
      .flatMap(node => node.declaration?.declarations ?? [])
      .find(node => node.id?.name === name)?.init;
  }
  const registry = registration(ast, 'APP_REGISTRY');
  const opaque = [];
  const ids = [];
  let entries = registry;
  let sourceFile = file;
  if (expectedIds && !validScreenLookup(ast)) {
    return { ids, opaque: [{ reason: 'unresolved_screen_app_ids', sourceFile }] };
  }
  if (file && registry?.type === 'Identifier' && registry.name === 'launches') {
    traverse(ast, {
      VariableDeclarator(path) {
        const module = '../composition/generated/launches.mjs';
        if (path.node.init !== registry || !imported(path, 'launches', null, null, module, 'launches')) return;
        sourceFile = resolve(dirname(file), module);
        entries = parseFile(readSource, sourceFile, text => registration(parse(text), 'launches'));
      },
    });
  }
  if (entries?.type !== 'ObjectExpression')
    return { ids, opaque: [{ reason: 'screen_app_inventory_unavailable', sourceFile }] };
  for (const property of entries.properties) {
    const key = property.key;
    const id = literal(key) ?? (key?.type === 'Identifier' ? key.name : null);
    if (property.type !== 'ObjectProperty' || property.computed || !id || ids.includes(id)) {
      opaque.push({ reason: 'dynamic_screen_app', sourceFile });
    } else {
      ids.push(id);
    }
  }
  if (expectedIds && (ids.length !== expectedIds.length || expectedIds.some(id => !ids.includes(id)))) {
    opaque.push({ reason: 'screen_app_inventory_unavailable', sourceFile });
  }
  return { ids, opaque };
}

export const browserRouteSources = {
  sourceFile: fileURLToPath(new URL('../src/main.jsx', import.meta.url)),
  applicationRegistry: fileURLToPath(new URL('../src/lib/appRegistry.js', import.meta.url)),
  nested: [{ parent: '/admin/*', sourceFile: fileURLToPath(new URL('../src/Apps/AdminApp.jsx', import.meta.url)) }],
};

export function buildBrowserRouteInventory({ sourceFile, applicationRegistry, nested = [] }, read = readLocalFile) {
  const manifest = parseFile(read, sourceFile, (source, file) => browserRoutesFromSource(source, file, nested, read));
  manifest.applications = parseFile(read, applicationRegistry,
    (source, file) => screenApplicationsFromSource(source, file, read, SCREEN_APP_IDS));
  manifest.nested = nested.map(({ sourceFile, parent }) => {
    const inventory = parseFile(read, sourceFile, (source, file) => browserRoutesFromSource(source, file, nested, read));
    return { parent, routes: inventory.routes, opaque: inventory.opaque };
  });
  return manifest;
}

export function browserRouteInventoryPlugin(sources = browserRouteSources) {
  return {
    name: 'dayside-browser-route-inventory',
    apply: 'build',
    generateBundle() {
      const manifest = buildBrowserRouteInventory(sources);
      this.emitFile({ type: 'asset', fileName: '.dayside-browser-routes.json', source: JSON.stringify(manifest) });
    },
  };
}
