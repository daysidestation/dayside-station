// This pass is independent of request detection. Even a slot inside a callback,
// an anonymous default export or a component with no detectable reads counts.
import { VISITOR_KEYS } from '@babel/types';

const slots = new Set(['DataSlot', 'LoadingState', 'ReadSlot', 'PlanReadSlot', 'WaitSlot', 'SchoolRead', 'PanelFrame']);
const stable = /^[\w.-]+$/;
export function declarations(program, file, source) {
  const aliases = new Map(), records = [], errors = [];
  const text = node => node && source.slice(node.start, node.end);
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    for (const spec of node.specifiers) {
      aliases.set(spec.local.name, spec.imported?.name ?? node.source.value.split('/').pop().split('.')[0]);
    }
  }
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
      }
    }
    if (node.type === 'CallExpression' && (aliases.get(node.callee.name) ?? node.callee.name ?? node.callee.property?.name) === 'useLoadingRegion') {
      const [component, region, , type] = node.arguments;
      const componentId = component?.value, regionId = region?.value, waitType = type?.value ?? 'api';
      const kind = componentId && regionId ? 'region' : ['host','code'].includes(waitType) ? 'registry' : 'forward';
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
