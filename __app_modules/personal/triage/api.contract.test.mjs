import { expect, it, vi } from 'vitest';
import { personalFixture } from '../../../tests/_lib/api-contract/triageFixture.mjs';
import { createTriageRuntime } from './server/composition.mjs';

const owner = '__app_modules/personal/triage';
const base = '/api/v1/triage';
const now = Date.parse('2026-01-15T05:00:00Z');
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const mail = (id, automated) => ({ ref: { provider: 'mail', accountId: 'reader', kind: 'message', id }, threadId: 'thread-' + id, version: 'v1', from: { name: 'Garden club', address: 'club@mail.example' }, to: ['reader@mail.example'],
  subject: 'Letter ' + id, snippet: 'About the garden', receivedAt: now - 86400000, labels: ['INBOX'], starred: false, hasAttachments: false, automated, ownerRepliedInThread: false });

// The mailbox, the task service and both decision services are spies. Nothing is sent or fetched.
async function setup() {
  const files = new Map(), messages = [mail('sorted', true), mail('one', false), mail('two', false)];
  const writeAtomic = vi.fn(async (path, data, user) => { files.set(user + '/' + path, structuredClone(data)); return true; });
  const readStrict = vi.fn(async (path, user) => structuredClone(files.get(user + '/' + path) ?? null));
  const mailbox = { capabilities: vi.fn(() => ({ read: true, modify: true, compose: true, send: true })), listInbox: vi.fn(async () => structuredClone(messages)),
    getMessage: vi.fn(async (_user, id) => messages.find(message => message.ref.id === id) ?? null), senderHistory: vi.fn(async () => ({ sentToCount: 0 })),
    archive: vi.fn(async () => ({ version: 'v2' })), unarchive: vi.fn(async () => ({ version: 'v3' })), createDraft: vi.fn(async () => ({ draftId: 'draft-1' })), updateDraft: vi.fn(async () => ({ draftId: 'draft-1' })), sendDraft: vi.fn(async () => ({ messageId: 'sent-1' })) };
  const evaluate = vi.fn(async subject => ({ answers: { disposition: { type: 'choice', choice: subject.subject === 'Letter sorted' ? 'archive' : 'keep', confidence: subject.subject === 'Letter sorted' ? 0.99 : 0.5, probabilities: {} }, urgent: { type: 'yesNo', probability: 0 } } }));
  const chatStructured = vi.fn(async () => ({ body: 'Thank you.' }));
  const users = ['reader', 'other', 'child', 'admin'];
  const fixture = await personalFixture({ owner, count: 13, actions: ['triage.history', 'triage.write'], owned: row => row.sourceOwner === owner, mount: app => app.use(base, createTriageRuntime({
    configuration: () => ({ triage: { enabled: true, defaults: { mode: 'live' }, users: { reader: {}, other: {}, child: {} } } }), defaultUsername: 'other', isKnownUser: name => users.includes(name),
    dataService: { user: { readStrict, writeAtomic } }, mailbox, work: null, decisionGateway: { evaluate }, aiGateway: { chatStructured }, agentsScheduler: null, clock: () => now, logger }).router) });
  const spies = [writeAtomic, readStrict, evaluate, chatStructured, ...Object.values(mailbox)];
  return { ...fixture, files, mailbox, writeAtomic, readStrict, spies };
}
const reads = ['/status', '/summary', '/session', '/log'];
const writes = [['/run', '/run'], ['/cards/card-1/answer', '/cards/{cardId}/answer', { choice: 'archive' }], ['/cards/card-1/resolve', '/cards/{cardId}/resolve', { happened: true }], ['/cards/card-1/skip', '/cards/{cardId}/skip'], ['/log/log.1/undo', '/log/{entryId}/undo']];
const cardsOf = async f => f.valid('get', base + '/session', await f.as('reader').get(base + '/session').expect(200)).cards.filter(card => card.kind === 'email');

it('refuses every route without a session, a grant or the member’s own identity, and touches nothing', async () => {
  const f = await setup();
  const refused = async (name, status, query = {}) => {
    for (const path of reads) for (const method of ['get', 'head']) await f.as(name)[method](base + path).query(query).expect(status);
    for (const [path, , body] of writes) await f.as(name).post(base + path).query(query).send(body).expect(status);
  };
  await refused(null, 401);
  await refused('reader', 403);
  for (const name of ['reader', 'admin']) for (const action of ['triage.history', 'triage.write']) f.grant(action, name);
  // Naming somebody else is refused for members and administrators alike.
  for (const query of [{ username: 'other' }, { user: 'other' }, { userId: 'other' }, { personId: 'person-other' }, { household: 'another' }]) {
    await refused('reader', 403, query);
    await refused('admin', 403, query);
  }
  await f.as('reader').post(base + '/cards/card-1/answer').send({ choice: 'archive', username: 'other' }).expect(403);
  f.state.current = false;
  await refused('reader', 401);
  for (const spy of f.spies) expect(spy).not.toHaveBeenCalled();
});

it('reads only the signed-in member’s list, and reading never allows a decision', async () => {
  const f = await setup();
  f.files.set('other/apps/triage/queue', { passId: 'pass.other', builtAt: 1, cards: [{ cardId: 'other-card', kind: 'email', step: 'unsure', status: 'open', display: { title: 'Private' } }] });
  f.grant('triage.history');
  for (const path of reads) {
    const body = f.valid('get', base + path, await f.as('reader').get(base + path).expect(200));
    expect(JSON.stringify(body)).not.toContain('Private');
    expect((await f.as('reader').head(base + path).expect(200)).text).toBeFalsy();
  }
  expect(f.valid('get', base + '/status', await f.as('reader').get(base + '/status').expect(200)).username).toBe('reader');
  expect(f.readStrict.mock.calls.every(([, user]) => user === 'reader')).toBe(true);
  for (const [path, , body] of writes) await f.as('reader').post(base + path).send(body).expect(403);
  expect(f.writeAtomic).not.toHaveBeenCalled();
  expect(f.mailbox.archive).not.toHaveBeenCalled();
});

it('sorts, decides and undoes for the signed-in member only', async () => {
  const f = await setup();
  f.grant('triage.history'); f.grant('triage.write'); f.grant('triage.write', 'other'); f.grant('triage.history', 'other');
  const reader = f.as('reader');
  expect(f.valid('post', base + '/run', await reader.post(base + '/run').expect(200)).preDone.archived).toBe(1);
  expect(f.mailbox.archive.mock.calls).toEqual([['reader', 'sorted']]);
  const [first, second] = await cardsOf(f);
  const at = (card, verb) => `${base}/cards/${card.cardId}/${verb}`, route = verb => `${base}/cards/{cardId}/${verb}`;
  // The card id alone gives another member nothing.
  f.valid('post', route('answer'), await f.as('other').post(at(first, 'answer')).send({ choice: 'archive' }).expect(404));
  f.valid('post', route('skip'), await f.as('other').post(at(first, 'skip')).expect(404));
  f.valid('post', route('resolve'), await f.as('other').post(at(first, 'resolve')).send({ happened: true }).expect(404));
  expect(f.mailbox.archive).toHaveBeenCalledTimes(1);

  expect(f.valid('post', route('skip'), await reader.post(at(first, 'skip')).expect(200)).outcome).toBe('skipped');
  f.valid('post', route('answer'), await reader.post(at(first, 'answer')).send({ choice: 'fly' }).expect(400));
  const { entryId, outcome } = f.valid('post', route('answer'), await reader.post(at(first, 'answer')).send({ choice: 'archive' }).expect(200));
  expect(outcome).toBe('applied');
  expect(f.mailbox.archive).toHaveBeenLastCalledWith('reader', first.ref.id);
  for (const [verb, body] of [['answer', { choice: 'archive' }], ['skip', {}], ['resolve', { happened: true }]]) f.valid('post', route(verb), await reader.post(at(first, verb)).send(body).expect(409));

  const undo = base + '/log/' + entryId + '/undo';
  expect(f.valid('post', base + '/log/{entryId}/undo', await f.as('other').post(undo).expect(200)).outcome).toBe('not_undoable');
  expect(f.mailbox.unarchive).not.toHaveBeenCalled();
  expect(f.valid('post', base + '/log/{entryId}/undo', await reader.post(undo).expect(200)).outcome).toBe('undone');
  expect(f.mailbox.unarchive.mock.calls).toEqual([['reader', first.ref.id]]);
  expect(f.valid('get', base + '/log', await reader.get(base + '/log').expect(200)).entries.length).toBeGreaterThan(1);

  // A reply whose sending failed part way stays in doubt until the member says what happened.
  await reader.post(at(second, 'answer')).send({ choice: 'reply' }).expect(200);
  f.mailbox.sendDraft.mockRejectedValueOnce(new Error('lost connection'));
  expect(f.valid('post', route('answer'), await reader.post(at(second, 'answer')).send({ choice: 'send' }).expect(200)).inDoubt).toBe(true);
  f.valid('post', route('answer'), await reader.post(at(second, 'answer')).send({ choice: 'send' }).expect(409));
  f.valid('post', route('resolve'), await reader.post(at(second, 'resolve')).send({}).expect(400));
  expect(f.valid('post', route('resolve'), await reader.post(at(second, 'resolve')).send({ happened: false }).expect(200)).outcome).toBe('reopened');
  expect(f.mailbox.sendDraft).toHaveBeenCalledTimes(1);
  expect(f.writeAtomic.mock.calls.every(([, , user]) => user === 'reader')).toBe(true);
});

it('lets a guardian see only a child’s totals, and only when the household grants it', async () => {
  const f = await setup();
  f.grant('triage.history'); f.grant('triage.write');
  const see = path => f.as('reader').get(base + path).query({ personId: 'person-child' });
  await see('/summary').expect(403);
  f.grantFor('triage.history', 'reader', 'child');
  expect(f.valid('get', base + '/status', await see('/status').expect(200)).username).toBe('child');
  f.valid('get', base + '/summary', await see('/summary').expect(200));
  // The cards and the record of what was done need the child’s own session.
  await see('/session').expect(403);
  await see('/log').expect(403);
  await f.as('reader').post(base + '/run').query({ personId: 'person-child' }).expect(403);
  expect(f.mailbox.listInbox).not.toHaveBeenCalled();
});

it('declares its failures', async () => {
  const f = await setup();
  f.grant('triage.history'); f.grant('triage.write');
  f.readStrict.mockRejectedValue(new Error('unreadable'));
  for (const path of ['/summary', '/session', '/log']) f.valid('get', base + path, await f.as('reader').get(base + path).expect(500));
  for (const [path, route, body] of writes) f.valid('post', base + route, await f.as('reader').post(base + path).send(body).expect(500));
  f.state.sid = null;
  await f.as('reader').get(base + '/session').expect(401);
});
