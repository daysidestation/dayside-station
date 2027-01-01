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
        if (direction === 'hears' ? !hears.has(subject) : !sends.has(subject) && !sources.has(subject))
          out.findings.push({subject, path: background, code: 'missing-rule',
            message: `${serviceId} references an unknown ${direction} permission.`, remedy: permissionRepair});
      }
    }
  }
  out.limits!.push(`Counts receive families. Also checked ${sends.size} send rules and ${sources.size} source rules against permission names and service grants. Runtime authorization requires the native access tests.`);
  return {hears, sends, sources, subscriptions};
}

type Call = CallExpression | OptionalCallExpression;
function visit(value: unknown, inspect: (node: Call) => void) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) visit(item, inspect);
  } else if ('type' in value) {
    if (value.type === 'CallExpression' || value.type === 'OptionalCallExpression') inspect(value as Call);
    for (const child of Object.values(value)) visit(child, inspect);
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

function discover(ctx: Context, event: Outcome, topic: Outcome, rules: Rules) {
  const publications = new Map<string, Set<string>>(), subscribers = new Map<string, string>();
  const broadcasts = new Map<string, string>(), families = new Map<string, string>();
  const prefixes = new Map<string, string>();
  let unknownEvent = 0, unknownLive = 0;
  for (const path of ctx.files) {
    if (!production.test(path) || omit.test(path) || (!ctx.full && !focused.test(path))) continue;
    const source = ctx.read(path);
    const shared = path.startsWith('shared/contracts/') && source.includes('_TOPIC');
    if (!shared && !/useWebSocketSubscription|subscribeTopic|wsService|(?:eventBus|bus)\??\.\s*(?:broadcast|publish|subscribe)|#(?:publish|broadcast)\b/i.test(source)) continue;
    const body = statements(ctx, path, source);
    const variables = constants(body);
    if (shared) for (const [key, value] of variables) {
      if (!/_TOPIC(?:_PREFIX)?$/.test(key)) continue;
      const family = literal(value.type === 'ArrowFunctionExpression' ? value.body : value, variables, true)?.split(':')[0];
      if (family) families.set(family, path);
    }
    const adapter = /eventbus/i.test(path);
    visit(body, call => {
      const method = nameOf(call.callee);
      const receiver = call.callee.type === 'MemberExpression' || call.callee.type === 'OptionalMemberExpression'
        ? nameOf(call.callee.object) : undefined;
      const arg = call.arguments[0];
      if (method === 'send' && receiver === 'wsService') {
        if (!inspectSend(arg, variables, path, topic, rules)) unknownLive++;
        return;
      }
      if (method === 'useWebSocketSubscription' || method === 'subscribeTopic' || (method === 'subscribe' && receiver === 'wsService')) {
        const filter = arg?.type === 'Identifier' ? variables.get(arg.name) : arg;
        if (method !== 'subscribeTopic' && (filter?.type === 'ArrowFunctionExpression' || filter?.type === 'FunctionExpression')) {
          families.set('*', path);
          return;
        }
        for (const item of filter?.type === 'ArrayExpression' ? filter.elements : [filter]) {
          const family = literal(item, variables, true)?.split(':')[0];
          if (family) families.set(family, path);
          else unknownLive++;
        }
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
    });
  }
  for (const subject of broadcasts.keys()) {
    const listener = prefixes.get(subject.split(':')[0] + ':');
    if (listener && subject.includes(':')) subscribers.set(subject, listener);
  }
  topic.discovered = [...new Set([...families.keys(), ...rules.subscriptions])].sort();
  for (const [subject, path] of families) if (!rules.hears.has(subject))
    topic.findings.push({subject, path, code: 'missing', message: 'No receive rule covers this live family.', remedy: permissionRepair});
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
    if (!event.registered.includes(subject)) issue('missing', 'Check whether this server event crosses owners and needs a contract.');
    else if (consumers.has(subject) && !subscribers.has(subject)) issue('publisher-only', 'No direct server subscription observed for the declared consumer.');
    if (other) issue('multiple-publishers', 'Confirm publisher ownership with ' + other);
  }
  return [event, topic];
}
