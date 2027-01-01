import assert from 'node:assert/strict';
import test from 'node:test';
import { check } from './topics.ts';
import { evaluate } from '../runner.ts';
import type { Context, Policy } from '../types.ts';

const auth = '__backend/src/3_applications/auth/';
const live = auth + 'liveTopics.mjs';
const background = auth + 'backgroundService.mjs';
const events = '__docs/reference/core/business-events.md';
const producer = '__app_modules/learning/quiz/server/adapters/eventbus/Results.mjs';
const consumer = '__capabilities/stats/server/adapters/EventBusStats.mjs';
const browser = '__app_modules/learning/quiz/browser/Quiz.jsx';
const header = `## Topics

| Topic | Publisher | Names | Acts on it | If it is missed |
|---|---|---|---|---|`;
const row = '| `quiz.done` | Quiz | user ID | Stats | Read again |';
const rules = `
export const LIVE_TOPICS = Object.freeze({quiz: family(['school', 'media']), screen: family('own')});
export const LIVE_SENDS = Object.freeze({'quiz:submit': sender('school')});
const service = sender('service');
export const LIVE_SOURCES = Object.freeze({reader: service});
throw Error('must not run');
`;

function fixture(overrides: Record<string,string> = {}, full = false): Context {
  const files: Record<string,string> = {
    [live]: rules,
    [background]: 'const services = { relay: {live: { sends: ["reader"], hears: ["quiz"] }} };',
    [auth + 'sharedScreen.mjs']: 'const areas = { school, media };',
    [events]: [header, row, '', '### Fields', '| `id` | text |'].join('\n'),
    [producer]: `export const TOPIC = 'quiz.done';
      class Results { #bus; send(data) { this.#bus?.publish?.(TOPIC, data); } }
      eventBus.broadcast('quiz', {});
      // eventBus.broadcast('comment', {});
      throw Error('must not run');`,
    [consumer]: "eventBus.subscribe('quiz.done', onResult)",
    [browser]: "wsService.subscribeTopic(`screen:${id}`, show); wsService.send({topic:'quiz:submit'});",
    ...overrides,
  };
  return {root: '/fixture', files: new Set(Object.keys(files)), read: name => files[name], full};
}

function inspect(overrides: Record<string,string> = {}, full = false) {
  return check(fixture(overrides, full));
}

function enforce(overrides: Record<string,string>, full = false) {
  const policies: Policy[] = ['event','topic'].map(kind => ({
    id:kind+'.conformance', kind, version:1, mode:'block', checker:'topics',
    owner:'Fixture', reason:'Check declarations', registry:kind==='event' ? events : live,
  }));
  return evaluate(fixture(overrides,full), {policies,baseline:[],waivers:[]}, {topics:check});
}

test('server publish and live subscription evidence are distinct and never execute owner code', () => {
  const [event, topic] = inspect();
  assert.equal(event.kind, 'event');
  assert.equal(topic.kind, 'topic');
  assert.deepEqual(event.discovered, ['quiz.done']);
  assert.deepEqual(topic.discovered, ['quiz', 'screen']);
  for (const out of [event, topic]) {
    assert.deepEqual(out.registered, out.discovered);
    assert.deepEqual(out.findings, []);
  }
});

test('event table requires payload, producer, consumer and recovery, and preserves duplicate identities', () => {
  const [event] = inspect({[events]: [header, row, row.replace('user ID', ''), row.replace('Read again', '')].join('\n')});
  assert.deepEqual(event.registered, ['quiz.done', 'quiz.done', 'quiz.done']);
  assert.equal(event.findings.filter(f => f.path === events && f.code === 'incomplete-event').length, 2);
  assert.throws(() => inspect({[events]: '# No contract'}), /business-events/);
});

test('an undeclared server fact points to its producer and a lost producer leaves consumer evidence', () => {
  const [added] = inspect({[producer]: "eventBus.publish('quiz.changed', {})"});
  assert.ok(added.discovered.includes('quiz.changed'));
  assert.ok(added.findings.some(f => f.path === producer && f.subject === 'quiz.changed' && f.remedy.includes(events)
    && f.code === 'missing' && f.advisory));
  assert.ok(added.findings.some(f => f.path === consumer && f.subject === 'quiz.done' && f.advisory));
  const [removed] = inspect({[producer]: '', [consumer]: ''});
  assert.deepEqual(removed.discovered, []);
  assert.deepEqual(removed.registered, ['quiz.done']);
  assert.equal(removed.staleAdvisory, true);
});

test('a publication without its payload and competing publishers remain reviewable', () => {
  const [event] = inspect({[consumer]: "eventBus.publish('quiz.done'); eventBus.subscribe('quiz.done', onResult)"});
  assert.ok(event.findings.some(f => f.code === 'missing-payload' && f.path === consumer));
  assert.ok(event.findings.some(f => f.code === 'multiple-publishers' && f.advisory));
});

test('missing live permissions point to concrete callers, including later array elements and exact send keys', () => {
  const [, topic] = inspect({[browser]: `
    useWebSocketSubscription(['quiz', 'missing:client'], show);
    wsService.send({source: 'reader', topic: 'other'});
    wsService.send({topic: 'quiz:submit'});
    wsService.send({topic: 'quiz:new'});
  `});
  assert.deepEqual(topic.discovered, ['missing', 'quiz']);
  assert.ok(topic.findings.some(f => f.path === browser && f.subject === 'missing' && f.remedy.includes(live)));
  assert.deepEqual(topic.findings.filter(f => f.code === 'missing-send').map(f => f.subject), ['quiz:new']);
  assert.equal(topic.staleAdvisory, true);
});

test('permissions reject duplicate send rules, unknown areas, malformed receiver rows and unresolved service grants', () => {
  const [, topic] = inspect({
    [live]: rules.replace("'media'", "'unknown'").replace("family('own')", 'family([])')
      .replace("{'quiz:submit'", "{'quiz:submit': sender('ambient'), 'quiz:submit'"),
    [background]: 'const services = { relay: {live: {sends:["no-send"], hears:["no-hear"]}} };',
  });
  assert.ok(topic.findings.some(f => f.path === live && f.code === 'duplicate-rule'));
  assert.ok(topic.findings.filter(f => f.path === live && f.code === 'invalid-permission').length >= 3);
  for (const id of ['no-send', 'no-hear']) assert.ok(topic.findings.some(f => f.path === background && f.subject === id));
  assert.throws(() => inspect({[live]: rules.replace("screen: family('own')", '...unsafe()')}), /liveTopics/);
});

test('full mode includes nested clients, leaves dynamic references unresolved and skips tests', () => {
  const target = '__app_modules/learning/quiz/browser/views/Review.tsx';
  const files = {
    [target]: 'wsService.subscribeTopic("new", render); wsService.subscribeTopic(`dynamic${suffix}`, show);',
    [target.replace('.tsx', '.test.tsx')]: 'wsService.subscribeTopic("fixture", show);',
  };
  assert.deepEqual(inspect(files)[1].discovered, ['quiz', 'screen']);
  const [, topic] = inspect(files, true);
  assert.deepEqual(topic.discovered, ['new', 'quiz', 'screen']);
  assert.ok(topic.findings.some(f => f.path === target && f.subject === 'new'));
  assert.ok(topic.limits?.some(line => /dynamic/i.test(line)));
});

test('service subscriptions and shared topic factories count independently of browser and server usage', () => {
  const shared = 'shared/contracts/media/topics.mjs';
  const [, topic] = inspect({
    [browser]: '',
    [background]: 'const services = { client: {live: {hears: ["screen"]}} }',
    [shared]: "export const STATUS_TOPIC = id => `status:${id}`; export const OTHER = 'ignored';",
  });
  assert.deepEqual(topic.discovered, ['quiz', 'screen', 'status']);
  assert.ok(topic.findings.some(f => f.path === shared && f.subject === 'status'));
});

test('predicate subscriptions request the wildcard, and rule options cannot replace the declared audience', () => {
  const [, topic] = inspect({
    [browser]: 'wsService.subscribe(msg => msg.type === "x", render)',
    [live]: rules.replace("screen: family('own')", "screen: family('own', {hears:['every']}), '*': family('every')"),
  });
  assert.ok(topic.discovered.includes('*'));
  for (const subject of ['screen', '*']) assert.ok(topic.findings.some(f => f.path === live && f.subject === subject));
});

test('full mode reconciles event patterns carried by a live family with server prefix subscriptions', () => {
  const contract = row.replace('quiz.done', 'trigger:<location>:<modality>');
  const [event, topic] = inspect({
    [events]: [header, contract].join('\n'),
    [producer]: 'class Trigger { #broadcast; fire(location, modality) { this.#broadcast({ topic: `trigger:${location}:${modality}` }) } }',
    [consumer]: "const matches = topic => typeof topic === 'string' && topic.startsWith('trigger:'); eventBus.subscribePattern(matches, act);",
    [live]: rules.replace('quiz: family', "trigger: family('server'), quiz: family"),
  }, true);
  assert.deepEqual(event.discovered, ['trigger:<location>:<modality>']);
  assert.deepEqual(event.findings, []);
  assert.ok(topic.discovered.includes('trigger'));
});

test('a missing separator cannot silently discard the first event declaration', () => {
  assert.throws(() => inspect({[events]: [header.split('\n').slice(0,-1).join('\n'), row, row].join('\n')}), /business-events/);
});

test('blocking mode retains one advisory per inferred server event without losing inventory', () => {
  for (const full of [false, true]) {
    const report = enforce({[producer]: "eventBus.publish('quiz.done', {}); eventBus.publish('quiz.changed', {})"}, full);
    assert.equal(report.blocked, false);
    const event = report.results[0];
    assert.equal(event.status, 'warn');
    assert.deepEqual([event.discovered, event.registered], [2, 1]);
    assert.deepEqual(event.findings.map(f => [f.subject,f.path,f.disposition]), [['quiz.changed',producer,'advisory']]);
  }
});

test('blocking mode rejects malformed event contracts and missing payloads even for inferred events', () => {
  const cases: [Record<string,string>, string][] = [
    [{[events]: [header, row, row].join('\n')}, 'duplicate'],
    [{[events]: [header, row.replace('Read again', '')].join('\n')}, 'incomplete-event'],
    [{[producer]: "eventBus.publish('quiz.changed')"}, 'missing-payload'],
  ];
  for (const [files, code] of cases) {
    const report = enforce(files);
    assert.equal(report.blocked, true);
    assert.ok(report.results[0].findings.some(f => f.code === code && f.disposition === 'new'));
  }
  assert.equal(enforce({[events]:'# Unreadable table'}).blocked, true);
  assert.equal(enforce({}).blocked, false);
});

test('live permissions block independently of event inference and dynamic clients', () => {
  const dynamic = "wsService.subscribeTopic(selected, show); wsService.send(message)";
  assert.equal(enforce({[browser]:dynamic}).blocked, false);
  const nested = '__app_modules/learning/quiz/browser/views/Signup.tsx';
  const files = {
    [producer]: "eventBus.publish('quiz.changed', {})",
    [nested]: dynamic + "; wsService.subscribeTopic('undocumented', show); wsService.send({topic:'quiz:new'})",
  };
  assert.equal(enforce(files).blocked, false);
  const report = enforce(files, true);
  assert.equal(report.blocked, true);
  assert.equal(report.results[0].status, 'warn');
  assert.deepEqual(report.results[1].findings.filter(f => f.disposition === 'new')
    .map(f => f.code).sort(), ['missing','missing-send']);
  assert.equal(enforce({[background]: 'const services = { relay:{live:{hears:["unknown"]}} }'}).blocked, true);
});

test('client subscriptions resolve named imports, local aliases, spreads and topic factories', () => {
  const [, topic] = inspect({
    [browser]: `
      import { TOPICS as feeds } from './feeds.js';
      const roomTopic = room => \`lesson:\${room}\`;
      function listen(room) {
        const fallback = room?.topic ?? 'ambient';
        const list = [fallback, ...feeds, roomTopic(room), ...dynamic];
        wsService.subscribe(list, render);
      }
    `,
    [browser.replace('Quiz.jsx', 'feeds.js')]: `
      const first = 'progress';
      export const TOPICS = [first, ...['inventory', 'screen:desk']];
      export const Unused = ['never'];
    `,
  }, true);
  assert.deepEqual(topic.discovered, ['ambient', 'inventory', 'lesson', 'progress', 'quiz', 'screen']);
  assert.ok(topic.limits?.some(line => /[1-9]\d* dynamic broadcasts/.test(line)));
});

test('only explicit socket subscriptions count, never source names, sends or unsubscribe commands', () => {
  const [, topic] = inspect({[browser]: `
    const command = 'bus_command';
    ws.send(JSON.stringify({type: command, action: 'subscribe', topics: [\`channel:\${id}\`, 'one']}));
    ws.send(JSON.stringify({type: command, action: 'unsubscribe', topic: 'gone'}));
    ws.send(JSON.stringify({type: 'message', source: 'reader', topic: 'source-only'}));
    wsService.send({source: 'reader', topic: 'send-only'});
    wsService.send({type: 'bus_command', action: 'unsubscribe', topic: 'removed'});
    queue.send({type: 'bus_command', action: 'subscribe', topic: 'not-a-socket'});
    wsService.subscribe(msg => msg.topic === 'local', render, {localOnly:true});
    wsService.subscribeTopic(\`partial\${id}:detail\`, render);
    wsService.subscribeTopic(unknown('claimed'), render);
    const values = ['unused'];
    values.push('stray');
  `}, true);
  assert.deepEqual(topic.discovered, ['channel', 'one', 'quiz']);
  assert.ok(!topic.findings.some(f => f.code === 'missing-send'));
  assert.ok(topic.limits?.some(line => /[1-9]\d* dynamic broadcasts/.test(line)));
});

test('only a proven colon prefix is a dynamic family, and a source is not a subscription', () => {
  const [, topic] = inspect({[browser]: `
    const prefix = 'room:';
    const room = id => prefix + id;
    const invalid = id => 'partial' + id;
    useWebSocketSubscription([room(id), invalid(id)], render);
    const source = 'reader';
    const frame = {source, topic: 'outbound'};
    wsService.send(frame);
  `}, true);
  assert.deepEqual(topic.discovered, ['quiz', 'room']);
  assert.ok(!topic.findings.some(f => f.code === 'missing-send'));
});

test('wildcard evidence must reach an explicit subscribe command from the same set', () => {
  const [, topic] = inspect({[browser]: `
    function sync() {
      const topics = new Set();
      if (needed) topics.add('*');
      const added = [...topics].filter(t => !seen.has(t)).sort();
      this.sendEphemeral({type: 'bus_command', action: 'subscribe', topics: added});
      const other = new Set();
      other.add('unrelated');
    }
  `});
  assert.deepEqual(topic.discovered, ['*', 'quiz']);
});

test('shadowed bindings and non-topic filters do not invent subscriptions', () => {
  const [, topic] = inspect({[browser]: `
    const TOPIC = 'unrelated';
    function listen(TOPIC) { wsService.subscribeTopic(TOPIC, handler); }
    wsService.subscribeTopic(['not-a-string'], handler);
    wsService.subscribeTopic('*', handler);
    wsService.subscribe([() => true], handler);
    const room = id => id;
    useWebSocketSubscription(room('unproven'), handler);
    const conditional = 'alpha' + dynamic;
    wsService.subscribe(conditional, handler);
    wsService.send({source: 'reader', topic: 'not-a-receiver'});
  `});
  assert.deepEqual(topic.discovered, ['quiz']);
});

const firmware = '__app_modules/learning/quiz/esp32/pad/Receiver.h';
const subscription = String.raw`String request = String("{\"type\":\"bus_command\",\"action\":\"subscribe\",\"topic\":\"pad:")
  + DEVICE_ID + "\"}";
  ws.sendTXT(request);`;

test('full scope identifies an ESP32 subscription request, independently of access or delivery', () => {
  const [, result] = inspect({[firmware]: subscription}, true);
  assert.deepEqual(result.discovered, ['pad', 'quiz', 'screen']);
  assert.ok(result.findings.some(f => f.code === 'missing' && f.path === firmware && f.subject === 'pad'));
  assert.ok(result.limits?.some(line => line.includes('1 firmware subscription')));
  const fixed = String.raw`String request = String("{\"type\":\"bus_command\",\"action\":\"subscribe\",\"topic\":\"pad:7\"}");
    ws.sendTXT(request);`;
  assert.deepEqual(inspect({[firmware]: fixed}, true)[1].discovered, result.discovered);
  assert.deepEqual(inspect({[firmware]: subscription})[1].discovered, ['quiz', 'screen']);
});

test('unresolved firmware expressions and unused frames supply no named receiver', () => {
  const [, result] = inspect({
    [firmware]: [
      '/* ' + subscription + ' */',
      subscription.split('\n').map(line => '// ' + line).join('\n'),
      subscription.replace('ws.sendTXT(request)', 'ws.sendTXT(other)'),
      subscription.replace('ws.sendTXT', 'request = other; ws.sendTXT'),
      subscription.replace('subscribe', 'unsubscribe'),
      subscription.replace('pad:', ''),
    ].join('\n'),
    [firmware.replace('/pad/', '/fixtures/')]: subscription,
  }, true);
  assert.deepEqual(result.discovered, ['quiz', 'screen']);
  assert.ok(result.limits?.some(line => line.includes('1 unresolved firmware')));
});

test('full mode counts named adapter broadcasts outside EventBus modules without exposing private publications', () => {
  const path = '__capabilities/requests/server/adapters/OutcomeNotifier.mjs';
  const source = `
    export const OUTCOME_TOPIC = 'result:posted';
    export const UNUSED_TOPIC = 'unused';
    export class Notifier {
      #broadcast; #publish;
      announce(payload) {
        this.#broadcast(OUTCOME_TOPIC, payload);
        this.#publish('private', payload);
      }
    }
  `;
  const [event, topic] = inspect({[path]: source}, true);
  assert.ok(topic.discovered.includes('result'));
  assert.ok(!topic.discovered.includes('private') && !topic.discovered.includes('unused'));
  assert.ok(!event.discovered.includes('result:posted'));
  assert.ok(topic.findings.some(f => f.subject === 'result' && f.path === path));
  const [, covered] = inspect({[path]: source, [live]: rules.replace('quiz: family', "result: family('parent'), quiz: family")}, true);
  assert.ok(!covered.findings.some(f => f.subject === 'result'));
});
