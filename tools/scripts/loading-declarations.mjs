// This pass is independent of request detection. Even a slot inside a callback,
// an anonymous default export or a component with no detectable reads counts.
import traverseModule from '@babel/traverse';
import { VISITOR_KEYS } from '@babel/types';

const traverse = traverseModule.default ?? traverseModule;
const slots = new Set(['DataSlot', 'LoadingState', 'ReadSlot', 'PlanReadSlot', 'WaitSlot', 'SchoolRead', 'PanelFrame']);
const stable = /^[\w.-]+$/;

// DataSlot starts its second clock only for refreshing with a settled
// outcome. refreshFailed can finish that clock but cannot start it.
function possible(path) {
  if (!path.node || path.isJSXEmptyExpression()) return true;
  if (path.isLogicalExpression({operator:'&&'})) return possible(path.get('left')) && possible(path.get('right'));
  if (path.isConditionalExpression()) {
    const test = path.get('test').evaluateTruthy();
    return (test !== false && possible(path.get('consequent'))) || (test !== true && possible(path.get('alternate')));
  }
  return path.evaluateTruthy() !== false;
}

// null keeps an opaque spread visible for review without inventing a wait.
function either(a, b) {
  if (a || b) return true;
  return a === null || b === null ? null : false;
}

// Fold the props left to right. An optional spread can leave the preceding
// value intact. An unconditional false overrides it. Resolve local bindings
// in the scope of the use, including helpers declared below the slot.
function spreadRefresh(path, previous, seen = new Set()) {
  const unknown = previous || null;
  if (!path.node || seen.has(path.node)) return unknown;
  if (path.isLiteral() && !path.isTemplateLiteral()) return previous;
  const next = (child, prior = previous) => spreadRefresh(child, prior, new Set(seen).add(path.node));
  if (path.isIdentifier()) {
    const value = path.resolve();
    return value === path ? unknown : next(value);
  }
  if (path.isConditionalExpression()) {
    const test = path.get('test').evaluateTruthy();
    return either(test !== false && next(path.get('consequent')), test !== true && next(path.get('alternate')));
  }
  if (path.isLogicalExpression({operator:'&&'})) {
    const test = path.get('left').evaluateTruthy();
    return either(test !== true && previous, test !== false && next(path.get('right')));
  }
  if (path.isObjectExpression()) {
    return path.get('properties').reduce((active, property) => {
      if (property.isSpreadElement()) return next(property.get('argument'), active);
      const { key, computed } = property.node;
      if (computed) return active || null;
      return (key.name ?? key.value) === 'refreshing' ? possible(property.get('value')) : active;
    }, previous);
  }
  if (path.isCallExpression()) {
    const callee = path.get('callee');
    const binding = callee.scope.getBinding(callee.node.name);
    // Both imported helpers return refreshing alongside outcome and refreshFailed.
    if (binding?.path.isImportSpecifier()) {
      const { imported } = binding.path.node;
      const module = binding.path.parent.source.value.split('/').pop().split('.')[0];
      return (module === 'stationRead' && imported.name === 'stationRead')
        || (module === 'useExerciseWorkspace' && imported.name === 'exerciseSlot') || unknown;
    }
    const fn = callee.resolve();
    if (fn.isFunction()) {
      const body = fn.get('body');
      if (!body.isBlockStatement()) return next(body);
      const result = body.get('body').find(statement => statement.isReturnStatement());
      if (result) return next(result.get('argument'));
    }
  }
  return unknown;
}

function refreshingResource(value, seen = new Set()) {
  if (!value?.node) return false;
  const resource = value.resolve();
  if (seen.has(resource.node)) return null;
  if (resource.isArrayExpression()) {
    const nested = new Set(seen).add(resource.node);
    return resource.get('elements').reduce((active, item) => either(active, refreshingResource(item, nested)), false);
  }
  if (resource.isObjectExpression()) return spreadRefresh(resource, false);
  return possible(resource);
}

function startsRefresh(path, tag, literal) {
  const attrs = path.get('attributes');
  const input = name => {
    const value = attrs.find(a => a.node.name?.name === name)?.get('value');
    return value?.isJSXExpressionContainer() ? value.get('expression') : value;
  };
  if (tag === 'PanelFrame') return literal('state') !== 'loading' && refreshingResource(input('resource'));
  if (tag === 'PlanReadSlot') {
    const data = input('data'), loading = input('loading');
    if (!data || !loading || !possible(loading)) return false;
    if (!data.node) return true;
    const result = data.evaluate();
    return !result.confident || result.value != null;
  }
  if (!['DataSlot','ReadSlot','WaitSlot'].includes(tag) || literal('outcome') === 'loading') return false;
  return attrs.reduce((active, attr) => {
    if (attr.isJSXSpreadAttribute()) return spreadRefresh(attr.get('argument'), active);
    if (attr.node.name.name !== 'refreshing') return active;
    const value = attr.get('value');
    return possible(value.isJSXExpressionContainer() ? value.get('expression') : value);
  }, false);
}

export function declarations(program, file, source) {
  const aliases = new Map(), records = [], errors = [];
  const text = node => node && source.slice(node.start, node.end);
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    for (const spec of node.specifiers) {
      aliases.set(spec.local.name, spec.imported?.name ?? node.source.value.split('/').pop().split('.')[0]);
    }
  }
  const owners = new WeakMap(), candidates = new Map();
  const timers = new Set(), parameters = new Set();
  function visit(node, owner = '<module>') {
    if (node.type === 'VariableDeclarator' && node.init?.type === 'CallExpression'
        && (aliases.get(node.init.callee.name) ?? node.init.callee.name) === 'useLoadingRegion')
      timers.add(owner + '/' + node.id.name);
    if (node.type === 'FunctionDeclaration' && node.id) owner = node.id.name;
    if (node.type === 'VariableDeclarator' && node.id.name && /^[A-Z]/.test(node.id.name)) owner = node.id.name;
    for (const param of node.params ?? []) {
      if (param.type === 'ObjectPattern' && param.properties.some(p => p.key?.name === 'timing'))
        parameters.add(owner);
    }
    if (node.type === 'JSXOpeningElement') {
      owners.set(node, owner);
      const local = node.name.property?.name ?? node.name.name;
      const tag = aliases.get(local) ?? local;
      const attrs = new Map(node.attributes.map(a => [a.name?.name, a.value]));
      const literal = key => {
        const n = attrs.get(key);
        return n?.type === 'StringLiteral' ? n.value : n?.expression?.type === 'StringLiteral' ? n.expression.value : undefined;
      };
      const prop = key => text(attrs.get(key)?.expression);
      const instruct = file.includes('/instruct/') && ['Waiting','Roster'].includes(tag);
      if (slots.has(tag) || instruct || tag === 'RunnerLoading') {
        const location = { file, line:node.loc.start.line, owner, tag };
        const fail = why => errors.push(file + ':' + location.line + ' ' + tag + ' ' + why);
        const mode = literal('mode');
        const componentId = tag === 'RunnerLoading' ? 'SchoolRunner' : literal('componentId');
        const regionId = tag === 'RunnerLoading' ? mode : literal('regionId');
        const shape = prop('placeholder') ?? (tag === 'PanelFrame' ? 'LinesShape' : tag === 'RunnerLoading' ? 'shapes['+mode+']' : undefined);
        const inactive = tag === 'PanelFrame' && literal('state') === 'ok' || tag === 'DataSlot' && literal('outcome') === 'empty' && literal('empty') !== 'reserve' && !attrs.has(undefined);
        const forward = (slots.has(owner) || ['Roster','Waiting','RunnerLoading'].includes(owner))
          && (prop('componentId') === 'componentId' && prop('regionId') === 'regionId'
            || owner === 'ReadSlot' && prop('componentId') === 'props.componentId' && prop('regionId') === 'props.regionId'
            || owner === 'WaitSlot' && attrs.has(undefined)
            || owner === 'RunnerLoading' && prop('regionId') === 'mode');
        const timing = prop('timing');
        if (!inactive && !(forward && owner === 'WaitSlot') && (!shape || /^(null|undefined|false|Nothing)$|=>\s*null$/.test(shape))) fail('requires a shape');
        if (inactive || forward) records.push({...location, kind:inactive ? 'inactive' : 'forward', shape});
        else if (timing && stable.test(timing) && !['null','undefined','false'].includes(timing))
          records.push({...location, kind:'timed slot', timing, shape});
        else {
          if (![componentId, regionId].every(id => id && stable.test(id))) fail('requires literal componentId and regionId or owner timing');
          if (tag === 'RunnerLoading' && !['map','quiz','cards'].includes(mode)) fail('unknown mode');
          records.push({...location,kind:'region',componentId,regionId,shape,waitType:literal('waitType') ?? 'api'});
        }
        if (!forward) candidates.set(node, { location, componentId, regionId, literal, prop, shape, timing, site:records.at(-1) });
      }
    }
    if (node.type === 'CallExpression' && (aliases.get(node.callee.name) ?? node.callee.name ?? node.callee.property?.name) === 'useLoadingRegion') {
      const [component, region, , type] = node.arguments;
      const componentId = component?.value, regionId = region?.value, waitType = type?.value ?? 'api';
      const hostRefresh = file === '__capabilities/screen-host/browser/runtime/Placement.jsx'
        && owner === 'Hydration' && text(component) === 'widgetId' && regionId === 'sources' && waitType === 'refresh';
      const kind = componentId && regionId ? 'region' : hostRefresh || ['host','code'].includes(waitType) ? 'registry' : 'forward';
      if (kind === 'forward' && !(text(component) === 'componentId' && text(region) === 'regionId' && slots.has(owner)))
        errors.push(file + ':' + node.loc.start.line + ' useLoadingRegion requires stable identifiers');
      records.push({file,line:node.loc.start.line,owner,tag:'useLoadingRegion',kind,componentId,regionId,waitType});
    }
    for (const key of VISITOR_KEYS[node.type] ?? []) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(c => c && visit(c,owner));
      else if (child) visit(child,owner);
    }
  }
  visit(program);
  for (const site of records.filter(r => r.kind === 'timed slot')) {
    if (timers.has(site.owner + '/' + site.timing)) continue;
    if (site.timing === 'timing' && parameters.has(site.owner)) site.kind = 'forward';
    else errors.push(file + ':' + site.line + ' timing must come from useLoadingRegion or a forwarded timing prop');
  }
  if (candidates.size) traverse({type:'File', program}, {
    JSXOpeningElement(path) {
      const candidate = candidates.get(path.node);
      if (!candidate) return;
      const {location, componentId, regionId, literal, prop, shape, timing} = candidate;
      const refresh = startsRefresh(path, location.tag, literal);
      if (refresh === null) candidate.site.refreshUnresolved = true;
      if (!refresh) return;
      const declare = (site, component, region) => {
        if (![component, region].every(id => id && stable.test(id))) {
          errors.push(file + ':' + site.line + ' ' + site.tag + ' refresh requires literal componentId and regionId');
          return;
        }
        records.push({...site, kind:'region', componentId:component, regionId:region, waitType:'refresh', shape});
      };
      if (componentId && regionId) return declare(location, componentId, regionId);
      // A local wrapper can forward one ID and fix the other. Use each
      // caller's actual props, never infer a refresh from a sibling API.
      const binding = path.scope.getBinding(location.owner);
      const calls = binding?.referencePaths.map(ref => ref.parentPath)
        .filter(parent => parent.isJSXOpeningElement()) ?? [];
      if (timing !== 'timing' || !parameters.has(location.owner) || !calls.length
          || (!componentId && prop('componentId') !== 'componentId')
          || (!regionId && prop('regionId') !== 'regionId'))
        return declare(location, componentId, regionId);
      for (const call of calls) {
        const id = name => {
          const value = call.node.attributes.find(a => a.name?.name === name)?.value;
          return value?.value ?? value?.expression?.value;
        };
        declare({file, line:call.node.loc.start.line, owner:owners.get(call.node), tag:location.owner},
          componentId ?? id('componentId'), regionId ?? id('regionId'));
      }
    },
  });
  return {records, errors};
}

export function census(scans) {
  const sites = scans.flatMap(s => s.records), errors = scans.flatMap(s => s.errors);
  const regions = new Map();
  for (const site of sites.filter(s => s.kind === 'region')) {
    const { componentId, regionId, waitType, file, owner, line } = site;
    const key = [componentId,regionId,waitType].join('/');
    const first = regions.get(key);
    if (first && (first.file !== file || first.owner !== owner))
      errors.push(file+':'+line+' duplicates '+key+' from '+first.file+':'+first.line);
    else if (!first) regions.set(key,site);
  }
  return {regions:[...regions.keys()].sort(), sites, errors};
}

// Lexical owner names distinguish nested definitions. Separate blocks under
// the same named owner can still shadow a name, so number only those repeats
// in source order. Line numbers remain evidence, never part of the identity.
export function reviewKeys({ components, entries, inventory }) {
  const occurrences = new Map();
  const keys = new Set();
  for (const { file, name, scope } of components) {
    const base = `definition:${file}#${name}${scope ? '@' + scope : ''}`;
    const count = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, count);
    keys.add(count === 1 ? base : `${base}:${count}`);
  }
  for (const { id, role } of entries) keys.add(`role:${id}/${role}`);
  for (const region of inventory.regions) keys.add(`region:${region}`);
  return [...keys].sort();
}
