import { posix } from 'node:path';
import type { CallExpression, Node, OptionalCallExpression } from '@babel/types';
import type { Context, Outcome } from '../types.ts';
import { initializer, statements } from './pilot-source.ts';

const auth = '__backend/src/3_applications/auth/';
const live = auth + 'liveTopics.mjs';
const screens = auth + 'sharedScreen.mjs';
const background = auth + 'backgroundService.mjs';
const events = '__docs/reference/core/business-events.md';
const eventRepair = `Review producer, payload, consumers and recovery in ${events}. Preserve existing consumers during migration.`;
const permissionRepair = `Check the message direction and family against ${live}. Review permission with the owner before changing access.`;

function eventRows(ctx: Context, out: Outcome) {
  // Only the Topics table identifies events. Later tables describe payload fields.
  const table = ctx.read(events).match(/^## Topics\s+(\|[^\n]*(?:\n\|[^\n]*)*)/m)?.[1].split('\n');
  if (!table || table.length < 3 || !/^(?:\|\s*:?-+:?\s*){5}\|\s*$/.test(table[1])
      || !/^\|\s*Topic\s*\|\s*Publisher\s*\|\s*Names\s*\|\s*Acts on it\s*\|\s*If it is missed\s*\|/.test(table[0]))
    throw new Error('Cannot identify the Topics table in ' + events);
  const consumers = new Set<string>();
  for (const line of table.slice(2)) {
    const fields = line.trim().split('|').slice(1,-1).map(value => value.trim());
    const subject = /^`([^`]+)`/.exec(fields[0])?.[1];
    if (!subject?.trim()) throw new Error('Cannot identify a business event in ' + events);
    out.registered.push(subject);
    if (fields.length !== 5 || fields.some(field => !field))
      out.findings.push({subject, path: events, code: 'incomplete-event',
        message: 'Each event needs a publisher, payload, consumer and recovery plan.', remedy: eventRepair});
    if (fields[3] && !/^Nobody\b/.test(fields[3])) consumers.add(subject);
  }
  return consumers;
}

type Value = Node | null | undefined;
function nameOf(value: Value): string | undefined {
  if (value?.type === 'Identifier') return value.name;
  if (value?.type === 'PrivateName') return '#' + value.id.name;
  if (value?.type === 'StringLiteral') return value.value;
  if (value?.type === 'MemberExpression' || value?.type === 'OptionalMemberExpression')
    return value.computed ? undefined : nameOf(value.property);
}

function constants(body: ReturnType<typeof statements>) {
  const result = new Map<string, Node>();
  for (const node of body) {
    const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const {id, init} of declaration.declarations)
      if (id.type === 'Identifier' && init) result.set(id.name, init);
  }
  return result;
}

// Preserve duplicate keys before JS can collapse them. Reject opaque registries.
function entries(object: Value, path: string): [string, Node][] {
  if (object?.type === 'CallExpression' && object.callee.type === 'MemberExpression'
      && nameOf(object.callee.object) === 'Object' && nameOf(object.callee) === 'freeze') object = object.arguments[0];
  if (object?.type !== 'ObjectExpression') throw new Error('Expected literal permission table in ' + path);
  return object.properties.map(prop => {
    if (prop.type === 'ObjectProperty' && !prop.computed && (prop.key.type === 'Identifier' || prop.key.type === 'StringLiteral')) {
      const key = nameOf(prop.key)!;
      if (key.trim() && key !== '__proto__') return [key, prop.value];
    }
    throw new Error('Cannot read a literal permission key in ' + path);
  });
}

function permissions(ctx: Context, out: Outcome) {
  const areas = entries(constants(statements(ctx, screens)).get('areas'), screens).map(([area]) => area);
  const service = constants(statements(ctx, live)).get('service');
  function rules(table: string) {
    const receive = table === 'LIVE_TOPICS';
    const words = new Set([...areas, 'every', 'own', 'parent', 'connection', receive ? 'server' : 'service']);
    const seen = new Set<string>();
    for (const [subject, value] of entries(initializer(ctx, live, table), live)) {
      if (seen.has(subject)) out.findings.push({subject, path: live, code: 'duplicate-rule',
        message: `Repeated key in ${table}. Only the last rule takes effect.`, remedy: permissionRepair});
      seen.add(subject);
      const row = value.type === 'Identifier' && value.name === 'service' ? service : value;
      const call = row?.type === 'CallExpression' && row.callee.type === 'Identifier' &&
        row.callee.name === (receive ? 'family' : 'sender') ? row : undefined;
      const first = call?.arguments[0];
      const audience = first?.type === 'ArrayExpression' ? first.elements : [first];
      const options = call?.arguments[1];
      // family spreads its second argument last. An extra "hears" would override the declared audience.
      const invalidOptions = options && (!receive || entries(options, live).some(([key, item]) =>
        key !== 'safety' || item.type !== 'BooleanLiteral'));
      if (!audience.length || audience.some(item => item?.type !== 'StringLiteral' || !words.has(item.value))
          || invalidOptions || (receive && (subject.includes(':') || (subject === '*' &&
            (audience.length !== 1 || audience[0]?.type !== 'StringLiteral' || audience[0].value !== 'parent')))))
        out.findings.push({subject, path: live, code: 'invalid-permission',
        message: `Invalid key or permission in ${table}.`, remedy: permissionRepair});
    }
    return seen;
  }
  const hears = rules('LIVE_TOPICS'), sends = rules('LIVE_SENDS'), sources = rules('LIVE_SOURCES');
  out.registered = [...hears].sort();
  const services = entries(constants(statements(ctx, background)).get('services'), background);
  const subscriptions = new Set<string>();
  for (const [serviceId, value] of services) {
    const grant = new Map(entries(value, background)).get('live');
    if (!grant) continue;
    for (const [direction, list] of entries(grant, background)) {
      if (list.type !== 'ArrayExpression' || !['sends', 'hears'].includes(direction))
        throw new Error('Expected literal service live grants in ' + background);
      for (const item of list.elements) {
        if (item?.type !== 'StringLiteral') throw new Error('Cannot read service live grant in ' + background);
        const subject = item.value;
        if (direction === 'hears') subscriptions.add(subject);
        // `source@topic` lets a source send on that one topic, which must have a receive row.
        const [paired, pairedTopic] = subject.split('@');
        const known = pairedTopic === undefined ? sends.has(subject) || sources.has(subject) : sources.has(paired) && hears.has(pairedTopic);
        if (direction === 'hears' ? !hears.has(subject) : !known)
          out.findings.push({subject, path: background, code: 'missing-rule',
            message: `${serviceId} references an unknown ${direction} permission.`, remedy: permissionRepair});
      }
    }
  }
  out.limits!.push(`Counts receive families. Also checked ${sends.size} send rules and ${sources.size} source rules against permission names and service grants. Runtime authorization requires the native access tests.`);
  return {hears, sends, sources, subscriptions};
}

type Call = CallExpression | OptionalCallExpression;
function visit(value: unknown, inspect: (node: Call, scope?: Map<string, Node>) => void, scope?: Map<string, Node>) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) visit(item, inspect, scope);
  } else if ('type' in value) {
    if (scope && (value.type === 'FunctionDeclaration' || value.type === 'FunctionExpression' ||
        value.type === 'ArrowFunctionExpression' || value.type === 'ClassMethod' || value.type === 'ObjectMethod')) {
      const fn = value as Extract<Node, {params: unknown}>;
      scope = new Map(scope);
      for (const param of fn.params) if (param.type === 'Identifier') scope.delete(param.name);
    }
    if (scope && value.type === 'BlockStatement') {
      const block = value as Extract<Node, {type: 'BlockStatement'}>;
      scope = new Map([...scope, ...constants(block.body)]);
    }
    if (value.type === 'CallExpression' || value.type === 'OptionalCallExpression') inspect(value as Call, scope);
    for (const child of Object.values(value)) visit(child, inspect, scope);
  }
}

function literal(value: Value, constants: Map<string, Node>, family = false) {
  if (value?.type === 'Identifier') value = constants.get(value.name);
  if (value?.type === 'StringLiteral') return value.value;
  if (value?.type !== 'TemplateLiteral') return;
  const prefix = value.quasis[0].value.cooked;
  if (prefix && (!value.expressions.length || (family && prefix.includes(':')))) return prefix;
}

type Rules = ReturnType<typeof permissions>;
function inspectSend(message: Value, variables: Map<string, Node>, path: string, out: Outcome, rules: Rules) {
  if (message?.type !== 'ObjectExpression') return false;
  const fields = new Map<string, string>();
  for (const prop of message.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed) return false;
    const key = nameOf(prop.key);
    if (!key || !['source', 'topic', 'type'].includes(key)) continue;
    const id = literal(prop.value, variables);
    if (!id) return false;
    fields.set(key, id);
  }
  // liveSend looks up source, exact topic, family and finally type.
  const source = fields.get('source'), topic = fields.get('topic'), type = fields.get('type');
  const subject = topic || type || source;
  if (!subject) return false;
  if (!(source && rules.sources.has(source)) && !(topic && (rules.sends.has(topic) || rules.sends.has(topic.split(':')[0])))
      && !(type && rules.sends.has(type))) out.findings.push({subject, path, code: 'missing-send',
    message: 'No send rule matches this WebSocket message.', remedy: permissionRepair});
  return true;
}

const production = /^(?:(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/(?:server|browser|portable)|__backend\/src|frontend\/src|shared\/contracts)\/.+\.[cm]?[jt]sx?$/;
const omit = /(?:\.(?:test|spec|case|stories)\.|\/(?:tests?|__tests__|fixtures|vendor|dist|build|chromium)\/)/;
const focused = /\/(?:server|browser|src)\/[^/]+$|\/eventbus\/|\/[^/]*EventBus[^/]*$|^shared\/contracts\//;
const server = /\/server\/|^__backend\/src\//;
const bus = /^#?(?:eventBus|bus)$/i;

// Resolve only named, relative imports of exported constants. Keep the exporting
// module's bindings separate so an identically named client constant cannot leak in.
function clientBindings(ctx: Context, path: string, body: ReturnType<typeof statements>, variables: Map<string, Node>) {
  const imports = new Map<Node, Map<string, Node>>();
  for (const node of body) {
    if (node.type !== 'ImportDeclaration' || !node.source.value.startsWith('.')) continue;
    const target = posix.normalize(posix.join(posix.dirname(path), node.source.value));
    if (!production.test(target) || omit.test(target) || !ctx.files.has(target)) continue;
    if (!node.specifiers.some(spec => spec.type === 'ImportSpecifier')) continue;
    // An optional import may be outside the supported syntax. Leave its uses unresolved.
    let imported: ReturnType<typeof statements>;
    try { imported = statements(ctx, target); } catch { continue; }
    const values = constants(imported);
    const exported = constants(imported.filter(item => item.type === 'ExportNamedDeclaration'));
    for (const spec of node.specifiers) {
      if (spec.type !== 'ImportSpecifier' || spec.imported.type !== 'Identifier') continue;
      const value = exported.get(spec.imported.name);
      if (value) {
        variables.set(spec.local.name, value);
        imports.set(value, values);
      }
    }
  }
  return imports;
}

function clientTopics(arg: Value, scope: Map<string, Node>, imports: Map<Node, Map<string, Node>>,
  add: (family: string) => void, unknown: () => void, mode: 'filter' | 'exact' | 'command',
  additions: Map<Node, Node[]>) {
  const visiting = new Set<Node>();
  function read(value: Value, bindings: Map<string, Node>, factory = false, nested = false): void {
    if (!value || visiting.has(value)) return unknown();
    visiting.add(value);
    try {
      if (value.type === 'Identifier') {
        const next = bindings.get(value.name);
        return read(next, (next && imports.get(next)) || bindings, factory, nested);
      }
      if (value.type === 'ArrayExpression') {
        if (mode === 'exact' || factory) return unknown();
        for (const item of value.elements) read(item?.type === 'SpreadElement' ? item.argument : item, bindings, false, true);
        return;
      }
      if (mode === 'command' && value.type === 'NewExpression' && nameOf(value.callee) === 'Set') {
        for (const item of additions.get(value) ?? []) read(item, bindings, false, true);
        return unknown(); // Other additions and filtering are runtime-dependent.
      }
      if (mode === 'command' && value.type === 'CallExpression' && value.callee.type === 'MemberExpression'
          && ['filter', 'sort'].includes(nameOf(value.callee) ?? '')) {
        return read(value.callee.object, bindings, false, nested);
      }
      if (value.type === 'LogicalExpression' && ['??', '||'].includes(value.operator)) {
        if (factory) return unknown();
        if (value.left.type === 'StringLiteral' && (value.left.value || value.operator === '??')) {
          return read(value.left, bindings, false, nested);
        }
        read(value.left, bindings, false, nested);
        read(value.right, bindings, false, nested);
        return;
      }
      if (value.type === 'CallExpression' && value.callee.type === 'Identifier') {
        return read(value.callee, bindings, true, nested);
      }
      if (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression') {
        if (!factory) return mode === 'filter' && !nested ? add('*') : unknown();
        if (value.body.type === 'BlockStatement') return unknown();
        const local = new Map(bindings);
        for (const param of value.params) if (param.type === 'Identifier') local.delete(param.name);
        return read(value.body, local, false, nested);
      }
      if (factory) return unknown();
      const prefix = value.type === 'BinaryExpression' && value.operator === '+'
        ? literal(value.left, bindings, true) : undefined;
      const text = prefix?.includes(':') ? prefix : literal(value, bindings, true);
      const family = text?.split(':')[0];
      if (family?.trim() && !(mode === 'exact' && text === '*')) add(family);
      else unknown();
    } finally {
      visiting.delete(value);
    }
  }
  read(arg, scope);
}

function commandTopics(call: Call, scope: Map<string, Node>, receiver: string | undefined) {
  let arg: Value = call.arguments[0];
  if (arg?.type === 'CallExpression' && arg.callee.type === 'MemberExpression'
      && nameOf(arg.callee.object) === 'JSON' && nameOf(arg.callee) === 'stringify') arg = arg.arguments[0];
  else if (receiver !== 'wsService' && !(call.callee.type === 'MemberExpression' && call.callee.object.type === 'ThisExpression' && nameOf(call.callee) === 'sendEphemeral')) return;
  if (arg?.type === 'Identifier') arg = scope.get(arg.name);
  if (arg?.type !== 'ObjectExpression') return;
  const fields = new Map<string, Node>();
  for (const prop of arg.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed) return;
    const key = nameOf(prop.key);
    if (!key || fields.has(key)) return;
    fields.set(key, prop.value);
  }
  if (literal(fields.get('type'), scope) !== 'bus_command') return;
  const action = literal(fields.get('action'), scope);
  if (action === 'unsubscribe') return null;
  if (action !== 'subscribe') return;
  return fields.get('topics') ?? fields.get('topic');
}

// Recognize the two-statement ESP32 idiom only. A request in source says
// nothing about the installed build, identity, granted access or delivery.
function firmwareRequests(source: string, observe: (family?: string) => void) {
  if (!source.includes('bus_command')) return;
  // Tokenize just the literals and comments. Quoted log text is never code.
  const strings: string[] = [];
  const code = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g,
    token => token.startsWith('"') ? '@' + (strings.push(token) - 1) + '@' : ' ');
  const request = /\bString\s+(\w+)\s*=\s*String\s*\(\s*@(\d+)@\s*\)(?:\s*\+\s*\w+\s*\+\s*@(\d+)@)?\s*;\s*ws\s*\.\s*sendTXT\s*\(\s*\1\s*\)\s*;/g;
  for (const [, , start, end] of code.matchAll(request)) {
    let frame;
    try {
      const head = JSON.parse(strings[Number(start)]);
      const tail = end ? JSON.parse(strings[Number(end)]) : '';
      frame = JSON.parse(head + (end ? '<device>' : '') + tail);
    } catch { continue; } // Only the JSON subset of C++ string escapes is supported.
    if (frame?.type !== 'bus_command' || frame.action !== 'subscribe') continue;
    const family = typeof frame.topic === 'string' && frame.topic.split(':')[0];
    observe(family && /^[\w.-]+$/.test(family) ? family : undefined);
  }
}

function discover(ctx: Context, event: Outcome, topic: Outcome, rules: Rules) {
  const publications = new Map<string, Set<string>>(), subscribers = new Map<string, string>();
  const broadcasts = new Map<string, string>(), families = new Map<string, string>();
  const prefixes = new Map<string, string>();
  let unknownEvent = 0, unknownLive = 0, requests = 0, dynamicRequests = 0;
  for (const path of ctx.files) {
    if (ctx.full && /^(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/esp32\/.+\.(?:h|cpp|ino)$/.test(path) && !omit.test(path)) {
      firmwareRequests(ctx.read(path), family => {
        if (family) { requests++; families.set(family, path); }
        else dynamicRequests++;
      });
      continue;
    }
    if (!production.test(path) || omit.test(path) || (!ctx.full && !focused.test(path))) continue;
    const source = ctx.read(path);
    const shared = path.startsWith('shared/contracts/') && source.includes('_TOPIC');
    if (!shared && !/bus_command|useWebSocketSubscription|subscribeTopic|wsService|(?:eventBus|bus)\??\.\s*(?:broadcast|publish|subscribe)|#(?:publish|broadcast)\b/i.test(source)) continue;
    const body = statements(ctx, path, source);
    const variables = constants(body);
    if (shared) for (const [key, value] of variables) {
      if (!/_TOPIC(?:_PREFIX)?$/.test(key)) continue;
      const family = literal(value.type === 'ArrowFunctionExpression' ? value.body : value, variables, true)?.split(':')[0];
      if (family) families.set(family, path);
    }
    const adapter = /eventbus/i.test(path);
    const client = !server.test(path) && !shared;
    const scope = new Map(variables);
    const imports = client ? clientBindings(ctx, path, body, scope) : new Map<Node, Map<string, Node>>();
    const additions = new Map<Node, Node[]>();
    visit(body, (call, bindings = scope) => {
      const method = nameOf(call.callee);
      const receiver = call.callee.type === 'MemberExpression' || call.callee.type === 'OptionalMemberExpression'
        ? nameOf(call.callee.object) : undefined;
      const arg = call.arguments[0];
      if (client && method === 'add' && receiver && arg) {
        const target = bindings.get(receiver);
        if (target?.type === 'NewExpression' && nameOf(target.callee) === 'Set') {
          additions.set(target, [...(additions.get(target) ?? []), arg]);
        }
      }
      if (client && (method === 'send' || method === 'sendEphemeral')) {
        const command = commandTopics(call, bindings, receiver);
        if (command === null) return;
        if (command) {
          clientTopics(command, bindings, imports, family => families.set(family, path), () => unknownLive++, 'command', additions);
          return;
        }
      }
      if (method === 'send' && receiver === 'wsService') {
        const message = arg?.type === 'Identifier' ? bindings.get(arg.name) : arg;
        if (!inspectSend(message, bindings, path, topic, rules)) unknownLive++;
        return;
      }
      if (method === 'useWebSocketSubscription' || method === 'subscribeTopic' || (method === 'subscribe' && receiver === 'wsService')) {
        const options = call.arguments[2];
        if (method === 'subscribe' && options?.type === 'ObjectExpression' && options.properties.some(prop =>
          prop.type === 'ObjectProperty' && nameOf(prop.key) === 'localOnly' && prop.value.type === 'BooleanLiteral' && prop.value.value)) return;
        clientTopics(arg, bindings, imports, family => families.set(family, path), () => unknownLive++, method === 'subscribeTopic' ? 'exact' : 'filter', additions);
        return;
      }
      if (!server.test(path)) return;
      if (method === 'subscribePattern' && receiver && bus.test(receiver)) {
        const predicate = arg?.type === 'Identifier' ? variables.get(arg.name) : arg;
        let prefix: string | undefined;
        visit(predicate, node => {
          if (nameOf(node.callee) === 'startsWith') prefix = literal(node.arguments[0], variables);
        });
        if (prefix?.endsWith(':')) prefixes.set(prefix, path);
        else unknownEvent++;
        return;
      }
      // A trigger sends its topic in the envelope. Preserve the template slots for the business event table.
      if (method === '#broadcast' && arg?.type === 'ObjectExpression') {
        for (const prop of arg.properties) {
          if (prop.type !== 'ObjectProperty' || nameOf(prop.key) !== 'topic') continue;
          const value = prop.value;
          const prefix = literal(value, variables, true);
          if (!prefix) { unknownLive++; continue; }
          families.set(prefix.split(':')[0], path);
          if (value.type === 'TemplateLiteral' && value.expressions.every(item => item.type === 'Identifier')) {
            const subject = value.expressions.reduce((name, item, index) =>
              name + '<' + nameOf(item) + '>' + value.quasis[index + 1].value.raw, prefix);
            broadcasts.set(subject, path);
          }
        }
        return;
      }
      // Some server adapters accept just the bus's broadcast callback. A
      // named topic at the call site is a live family, not evidence that the
      // wrapper also delivers to private server listeners.
      if (!adapter && /\/(?:server\/adapters|1_adapters)\//.test(path) && method === '#broadcast'
          && arg?.type === 'Identifier' && /_TOPIC$/.test(arg.name) && call.arguments.length >= 2) {
        const subject = literal(arg, variables, true);
        if (subject?.trim()) families.set(subject.split(':')[0], path);
        else unknownLive++;
        return;
      }
      // Server publish stays private. Broadcast also reaches subscribers on the same bus.
      const bound = adapter && method === 'call' && bus.test(nameOf(arg) ?? '');
      const action = bound && receiver === 'publish' ? 'publish' : bound && receiver === 'deliver' ? 'broadcast'
        : receiver && bus.test(receiver) ? method : adapter && method === '#on' ? 'subscribe'
        : adapter && (method === '#publish' || method === '#broadcast') ? method.slice(1) : undefined;
      if (action !== 'publish' && action !== 'subscribe' && action !== 'broadcast') return;
      const subject = literal(call.arguments[bound ? 1 : 0], variables, action === 'broadcast');
      if (!subject?.trim()) {
        if (action === 'broadcast') unknownLive++;
        else unknownEvent++;
        return;
      }
      if (action === 'broadcast') {
        broadcasts.set(subject, path);
        families.set(subject.split(':')[0], path);
      } else if (action === 'subscribe') subscribers.set(subject, path);
      else {
        if (!publications.has(subject)) publications.set(subject, new Set());
        publications.get(subject)!.add(path);
        if (!call.arguments[bound ? 2 : 1]) event.findings.push({subject, path, code: 'missing-payload',
          message: 'The event publisher supplies no payload.', remedy: eventRepair});
      }
    }, client ? scope : undefined);
  }
  for (const subject of broadcasts.keys()) {
    const listener = prefixes.get(subject.split(':')[0] + ':');
    if (listener && subject.includes(':')) subscribers.set(subject, listener);
  }
  topic.discovered = [...new Set([...families.keys(), ...rules.subscriptions])].sort();
  for (const [subject, path] of families) if (!rules.hears.has(subject))
    topic.findings.push({subject, path, code: 'missing', message: 'No receive rule covers this live family.', remedy: permissionRepair});
  topic.limits!.push(ctx.full
    ? `${requests} firmware subscription request${requests === 1 ? '' : 's'} with a named family, ${dynamicRequests} unresolved firmware request${dynamicRequests === 1 ? '' : 's'}. Only adjacent ESP32 String and ws.sendTXT statements are recognized.`
    : 'Run full mode for direct ESP32 subscription requests.');
  topic.limits!.push(`${unknownLive} dynamic broadcasts, subscription filters or client messages unresolved. Indirect wrappers and relay firmware require native checks.`);
  event.limits!.push(`${unknownEvent} dynamic server calls unresolved. Delivery, ownership and payload compatibility require review.`);
  return {publications, subscribers, broadcasts};
}

export function check(ctx: Context): Outcome[] {
  const scope = ctx.full ? 'Application and capability server, browser and portable sources, backend and frontend src and shared contracts.'
    : 'Top-level server, browser and src files, event bus adapters and shared contracts. Run full mode for nested consumers.';
  const event: Outcome = {kind: 'event', discovered: [], registered: [], findings: [], staleAdvisory: true, limits: [
    scope, 'Counts static server publications and broadcasts with a server listener. Other broadcasts belong to the live topic check.',
  ]};
  const topic: Outcome = {kind: 'topic', discovered: [], registered: [], findings: [], staleAdvisory: true, limits: [scope]};
  const consumers = eventRows(ctx, event);
  const rules = permissions(ctx, topic);
  const {publications, subscribers, broadcasts} = discover(ctx, event, topic, rules);
  for (const [subject, path] of subscribers) {
    if (publications.has(subject)) continue;
    const producer = broadcasts.get(subject);
    if (producer) publications.set(subject, new Set([producer]));
    else if (event.registered.includes(subject)) event.findings.push({subject, path, advisory: true, code: 'consumer-only',
      message: 'A server subscriber has no observed publisher.', remedy: eventRepair});
  }
  event.discovered = [...publications.keys()].sort();
  for (const [subject, paths] of publications) {
    const [path, other] = paths;
    const issue = (code: string, message: string) => event.findings.push({subject, path, code, message, advisory: true, remedy: eventRepair});
    if (!event.registered.includes(subject)) event.findings.push({
      subject, path, code:'missing', advisory:true, inference:'cross-owner-event',
      message:'Check whether this server event crosses owners and needs a contract.', remedy:eventRepair,
    });
    else if (consumers.has(subject) && !subscribers.has(subject)) issue('publisher-only', 'No direct server subscription observed for the declared consumer.');
    if (other) issue('multiple-publishers', 'Confirm publisher ownership with ' + other);
  }
  return [event, topic];
}
