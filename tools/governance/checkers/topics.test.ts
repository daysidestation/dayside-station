import assert from 'node:assert/strict';
import test from 'node:test';
import { check } from './topics.ts';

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

function inspect(overrides: Record<string,string> = {}, full = false) {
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
  return check({root: '/fixture', files: new Set(Object.keys(files)), read: name => files[name], full});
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
