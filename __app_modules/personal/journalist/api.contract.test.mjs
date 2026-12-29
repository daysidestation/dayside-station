import { expect, it, vi } from 'vitest';
import { personalFixture } from '../../../tests/_lib/api-contract/journalistFixture.mjs';
import { createJournalistRouter } from './server/api/journalist.mjs';
import { ExportJournalMarkdown } from './server/application/usecases/ExportJournalMarkdown.mjs';
import { createJournalQuickInputs } from './server/application/services/journalQuickInputs.mjs';
import { JournalistApiService } from './server/application/JournalistApiService.mjs';

const owner = '__app_modules/personal/journalist';
const base = '/api/v1/journalist';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

// The bot, transcription and journal files are spies. No message is sent and nothing is transcribed.
async function setup({ limits, exporting = true } = {}) {
  const files = new Map();
  const voice = { transcribe: vi.fn(async () => 'A spoken note'), sendTranscription: vi.fn(async () => {}), sendNotUnderstood: vi.fn(async () => {}) };
  const saved = new Map();
  const text = { saveUserMessage: vi.fn(async entry => { saved.set(entry.chatId + entry.messageId, entry); }), execute: vi.fn(async () => {}) };
  const resolveConversationId = user => 'conversation-' + user;
  const inputs = createJournalQuickInputs({ processVoiceEntry: voice, processTextEntry: text, journalEntryRepository: { saveMessage: vi.fn(), findById: async (id, chat) => saved.get(chat + id) ?? null }, resolveConversationId, limits, logger,
    ledgerStore: { read: user => structuredClone(files.get(user) ?? null), write: (user, data) => { files.set(user, structuredClone(data)); return true; } },
    deviceConfig: key => key === 'kitchen' ? { quick_input: { journalist: ['reader'] } } : null });
  const findForOwner = vi.fn(async person => [{ date: '2026-01-02', period: 'morning', text: 'Written by ' + person.storageKey }]);
  const legacy = vi.fn(async () => { throw new Error('a chat may not be addressed directly'); });
  const api = new JournalistApiService({ exportJournal: exporting ? new ExportJournalMarkdown({ journalEntryRepository: { findForOwner, findByDateRange: legacy, findAll: legacy }, logger }) : null,
    initiatePrompt: { execute: legacy }, generateMorningDebrief: { execute: legacy }, sendMorningDebrief: { execute: legacy }, submitVoiceMemo: inputs.submitVoiceMemo, memoDeviceUsers: inputs.memoDeviceUsers,
    principalResolver: { resolve: name => name ?? 'other' }, resolveConversationId, logger });
  const fixture = await personalFixture({ owner, count: 14, actions: ['journalist.history', 'journalist.write'], deviceActions: ['journalist.intake.write', 'journalist.quick.write'],
    owned: row => (row.sourceOwner ?? owner) === owner,
    mount: app => app.use(base, createJournalistRouter(api, { quickInput: inputs.endpoints, logger })) });
  return { ...fixture, voice, text, files, findForOwner, legacy };
}
const recording = (sent, header = 'X-Dayside-Input-Id', id = 'input-1') => sent.set(header, id).type('audio/mp4').send(Buffer.from('sound'));
const note = (sent, id = 'note-1') => sent.set('X-Dayside-Input-Id', id).type('text/plain').send('A short note');
const signedNote = (f, name = 'reader', id) => note(f.as(name).post(base + '/text').query({ user: name }).set('Authorization', 'Bearer fixture'), id);
const untouched = f => { for (const spy of [f.legacy, ...Object.values(f.voice), ...Object.values(f.text)]) expect(spy).not.toHaveBeenCalled(); expect(f.files.size).toBe(0); };

it('gives a member only their own journal', async () => {
  const f = await setup();
  const reads = ['/health', '/journal', '/morning', '/trigger'];
  for (const path of reads) for (const method of ['get', 'head']) {
    await f.as(null)[method](base + path).expect(401);
    await f.as('reader')[method](base + path).expect(403);
  }
  f.grant('journalist.history');
  f.valid('get', base + '/health', await f.as('reader').get(base + '/health').expect(200));
  await f.as('reader').head(base + '/health').expect(200);
  const journal = query => f.as('reader').get(base + '/journal').query(query);
  const own = await journal({ startDate: '2026-01-01' }).expect(200);
  expect(own.headers['content-type']).toContain('text/markdown');
  expect(own.text).toContain('Written by reader');
  await journal({ chatId: 'conversation-reader' }).expect(200);
  await f.as('reader').head(base + '/journal').expect(200);
  expect(f.findForOwner.mock.calls.every(([person]) => person.storageKey === 'reader')).toBe(true);
  f.findForOwner.mockClear();
  for (const query of [{ chatId: 'conversation-other' }, { user: 'other' }, { personId: 'person-other' }, { username: 'other' }, { householdId: 'another' }]) await journal(query).expect(403);
  // An administrator is held to their own journal as well.
  f.grant('journalist.history', 'admin');
  await f.as('admin').get(base + '/journal').query({ personId: 'person-reader' }).expect(403);
  // A guardian who may see a child's history still may not download the child's journal.
  f.grantFor('journalist.history', 'reader', 'child');
  await journal({ personId: 'person-child' }).expect(403);
  // The prompts address chats directly, so nobody signed in may use them.
  for (const path of ['/morning', '/trigger']) for (const method of ['get', 'head']) await f.as('reader')[method](base + path).query({ chatId: 'conversation-reader' }).expect(403);
  // Reading does not allow writing.
  await signedNote(f).expect(403);
  f.state.current = false;
  for (const path of reads) await f.as('reader').get(base + path).expect(401);
  expect(f.findForOwner).not.toHaveBeenCalled();
  untouched(f);
});

it('says when downloading is not set up', async () => {
  const f = await setup({ exporting: false });
  f.grant('journalist.history');
  f.valid('get', base + '/journal', await f.as('reader').get(base + '/journal').expect(501));
});

it.each([['/voice', 'X-Dayside-Input-Id'], ['/memo', 'X-Dayside-Memo-Id']])('takes recordings at %s only from a device assigned to the member', async (path, header) => {
  const f = await setup();
  const send = (options, id) => recording(f.device(base + path, options), header, id);
  f.grant('journalist.intake.write'); f.grant('journalist.quick.write'); f.grant('journalist.write');
  await recording(f.as('reader').post(base + path).query({ user: 'reader' }), header).expect(401);
  await recording(f.as(null).post(base + path).query({ user: 'reader' }), header).expect(403);
  for (const options of [{ credential: null }, { credential: 'dlsc1~wrong' }, { user: 'other' }, { name: 'fleet:hall' }]) await send(options).expect(403);
  f.state.deviceGranted = false;
  await send().expect(403);
  f.state.deviceGranted = true;
  untouched(f);
  const taken = f.valid('post', base + path, await send().expect(200));
  expect(taken.memoId).toBe('input-1');
  expect(f.valid('post', base + path, await send().expect(200)).duplicate).toBe(true);
  expect(f.voice.transcribe).toHaveBeenCalledTimes(1);
  expect(f.text.saveUserMessage.mock.calls).toMatchObject([[{ chatId: 'conversation-reader', senderId: 'reader' }]]);
  f.valid('post', base + path, await send({}, 'not valid!').expect(400));
  f.valid('post', base + path, await f.device(base + path).set(header, 'input-3').type('application/json').send('{}').expect(415));
  f.state.deviceLive = false;
  await send({}, 'input-4').expect(403);
});

it('stops at the daily allowance', async () => {
  const f = await setup({ limits: { inputs: 1 } });
  await recording(f.device(base + '/memo'), 'X-Dayside-Memo-Id').expect(200);
  for (const [path, header] of [['/memo', 'X-Dayside-Memo-Id'], ['/voice', 'X-Dayside-Input-Id']]) f.valid('post', base + path, await recording(f.device(base + path), header, 'input-9').expect(429));
  expect(f.voice.transcribe).toHaveBeenCalledTimes(1);
});

it('takes a written note from the member’s own session or assigned device', async () => {
  const f = await setup();
  const route = base + '/text';
  await note(f.as(null).post(route).query({ user: 'reader' })).expect(401);
  await signedNote(f).expect(403);
  // Both the member's writing grant and the route's own grant are needed.
  f.grant('journalist.quick.write');
  await signedNote(f).expect(403);
  f.grant('journalist.write'); f.grant('journalist.quick.write', 'other');
  await signedNote(f, 'other').expect(403);
  await note(f.as('reader').post(route).query({ user: 'other' }).set('Authorization', 'Bearer fixture')).expect(403);
  await note(f.device(route, { user: 'other' })).expect(403);
  await note(f.device(route, { credential: 'dlsc1~wrong' })).expect(403);
  untouched(f);
  expect(f.valid('post', route, await signedNote(f).expect(200)).duplicate).toBe(false);
  f.valid('post', route, await note(f.device(route), 'note-2').expect(200));
  expect(f.text.saveUserMessage).toHaveBeenCalledTimes(2);
  expect(f.text.saveUserMessage.mock.calls.every(([sent]) => sent.senderId === 'reader')).toBe(true);
  f.text.saveUserMessage.mockRejectedValueOnce(new Error('unavailable'));
  f.valid('post', route, await signedNote(f, 'reader', 'note-3').expect(500));
  f.state.current = false;
  await signedNote(f, 'reader', 'note-4').expect(401);
  expect(f.text.saveUserMessage).toHaveBeenCalledTimes(3);
});

it('refuses every browser preflight without reading an entry', async () => {
  const f = await setup();
  for (const kind of ['memo', 'text', 'voice']) for (const who of [null, 'reader']) {
    f.valid('options', base + '/' + kind, await f.as(who).options(base + '/' + kind).set('Origin', 'https://elsewhere.example').expect(403));
  }
  untouched(f);
});
