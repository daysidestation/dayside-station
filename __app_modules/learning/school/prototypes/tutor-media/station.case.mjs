/**
 * A household with one School lesson and one invited tutor, on made-up data. School's own use case
 * owns the checkpoint. The real relay and gateway carry the tutor's requests.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { FakeCatalog, FakeSessionRepository, fakeClock, silentLogger } from '#testlib/school/lifecycleFakes.mjs';
import { BANK_IDS, MEDIA_BANK_ID, MEDIA_UNIT, fixtureBank, rawDocuments, rawManifests, rawUnits } from '#testlib/school/lifecycleFixtures.mjs';
import { GuestGateway, RelayLink } from '../../../../../__capabilities/connectivity/server/public.mjs';
import { createSigner, randomId, secretKey } from '../../../../../__capabilities/connectivity/portable/public.mjs';
import { allowPairing, memoryStore, startReferenceRelay } from '../../../../../__capabilities/connectivity/services/relay/public.mjs';
import { CurriculumAccess } from '../../server/application/CurriculumAccess.mjs';
import { RecordCheckpointAnswer } from '../../server/application/usecases/RecordCheckpointAnswer.mjs';

const LESSON = 'fractions', ROOM = 'lesson-fractions', SESSION = 'ses_1', HOME = 'home-one';

export async function startStation({ rooms, pages, sdk, output = null, host = '127.0.0.1', port = 0, relayPort = 0 }) {
  // School
  const clock = fakeClock(), bank = fixtureBank(MEDIA_BANK_ID), school = new FakeSessionRepository();
  const curriculum = new CurriculumAccess({ bankIds: () => BANK_IDS, clock: clock.epoch, logger: silentLogger, catalog: new FakeCatalog({
    units: rawUnits({ [MEDIA_UNIT]: { checkpoints: [{ at: 120, items: ['u1-q1'] }] } }), documents: rawDocuments(), manifests: rawManifests() }) });
  const answers = new RecordCheckpointAnswer({ curriculum, sessions: school, bankReader: { getBank: () => structuredClone(bank) }, clock: clock.now, logger: silentLogger });
  await school.appendEvent(SESSION, { type: 'created', at: clock.iso(), sessionId: SESSION, learnerId: 'kid1', unitId: MEDIA_UNIT });
  await school.appendEvent(SESSION, { type: 'media_dispatched', at: clock.iso(), sessionId: SESSION, dispatchId: 'd1', target: 'tablet', contentId: 'plex:1' });
  const lesson = { position: 120, checkpoint: null, progress: 'watching' }, watchers = new Set(), timeline = [];
  const view = () => ({ progress: lesson.progress, recording: Boolean(recording.id) });
  const changed = progress => { lesson.progress = progress; for (const publish of watchers) publish(view()); };
  const checkpoint = async () => {
    const { at, items, id } = (await curriculum.getUnit(MEDIA_UNIT)).checkpoints[0];
    // The learner's screen gets the question. The answer stays in School.
    return { id, at, items: items.map(item => { const { answer, ...question } = bank.items.find(row => row.id === item); return question; }) };
  };

  // Sharing, reduced to one invitation and one session
  const sessions = new Map(), invitations = new Map(), present = () => [...sessions.values()].some(row => Date.now() < row.expiresAt);
  const removals = new Set();
  // Recording runs only while everyone on the call agrees.
  const agreed = new Set(), recording = { id: null, startedBy: null, chain: Promise.resolve() };
  const consent = (who, yes) => {
    if (yes) agreed.add(who); else agreed.delete(who);
    return recording.chain = recording.chain.then(async () => {
      const wanted = output && agreed.has('learner') && [...sessions.keys()].some(id => agreed.has(id));
      if (wanted && !recording.id) recording.id = (await rooms.record(ROOM, output)).egress_id;
      if (!wanted && recording.id) { const id = recording.id; recording.id = null; await rooms.stopRecording(id); }
      changed(lesson.progress);
    });
  };
  const signer = await createSigner(), relaySigner = await createSigner(), store = memoryStore();
  const relay = await startReferenceRelay({ relay: 'relay.example', signer: relaySigner, store, host, port: relayPort });
  let link;
  const gateway = new GuestGateway({ installation: HOME, signer, send: message => link.send(message),
    onSessionEnd: id => { sessions.delete(id); void consent(id, false).catch(() => {}); removals.add('tutor-' + id); void remove(); },
    sessions: {
      async redeem({ invitation, key, prove }) {
        const row = invitations.get(invitation);
        if (!row || row.used || !await prove(row.stored)) return null;
        row.used = true;
        const session = { id: randomId(), key, expiresAt: Date.now() + row.lasts };
        sessions.set(session.id, session);
        return session;
      },
      find: async id => sessions.get(id) ?? null,
    },
    access: { decide: async ({ operation, resource }) => resource === LESSON && ['tutor.media', 'lesson.watch', 'lesson.checkpoint.open', 'recording.agree'].includes(operation) ? {} : null },
    operations: new Map(Object.entries({
      'tutor.media': { run: async ({ session }) => rooms.credential(ROOM, 'tutor-' + session.id) },
      'lesson.watch': { delivery: 'latest', subscribe: async ({ publish }) => { watchers.add(publish); publish(view()); return () => watchers.delete(publish); } },
      'recording.agree': { run: async ({ session, input }) => { await consent(session.id, input === true); return view(); } },
      'lesson.checkpoint.open': { run: async ({ input }) => {
        const next = await checkpoint();
        if (input?.checkpointId !== next.id) throw Object.assign(new Error('unknown'), { code: 'forbidden' });
        if (!lesson.checkpoint && lesson.progress === 'watching') { lesson.checkpoint = next; timeline.push({ event: 'asked', at: Date.now() }); changed('answering'); }
        return { progress: lesson.progress };
      } },
    })) });
  link = new RelayLink({ installation: HOME, signer, relay: 'relay.example', relayKey: relaySigner.key, pairingCode: await allowPairing({ store, now: Date.now }),
    receive: message => gateway.receive(message), onState: state => { if (state === 'offline') gateway.disconnected(); },
    open: handlers => { const socket = new WebSocket(`ws://127.0.0.1:${relay.port}/installation`);
      socket.on('open', handlers.opened).on('message', data => handlers.message(data.toString())).on('close', handlers.closed).on('error', () => {});
      return { send: text => socket.send(text), close: () => socket.close() }; } });
  link.start();
  // A removal the media server missed is tried again until it lands.
  async function remove() {
    for (const identity of [...removals]) await rooms.remove(ROOM, identity).then(() => removals.delete(identity), error => { if (error.code === 'not_found') removals.delete(identity); });
  }
  const timer = setInterval(() => { for (const row of sessions.values()) if (Date.now() >= row.expiresAt) gateway.revoke(row.id); void gateway.sweep(); void remove(); }, 250);

  // The learner's side, on the home network
  const files = { '/livekit-client.js': sdk };
  const http = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://station'), json = value => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(value));
    try {
      if (url.pathname === '/lesson') return json({ title: 'Fractions', position: lesson.position, checkpoint: lesson.checkpoint, tutor: present(), recording: Boolean(recording.id) });
      if (url.pathname === '/media') return json(rooms.credential(ROOM, 'learner'));
      if (url.pathname === '/recording') {
        let text = ''; for await (const part of req) text += part;
        await consent('learner', JSON.parse(text).agree === true); return json(view());
      }
      if (url.pathname === '/answer') {
        let text = ''; for await (const part of req) text += part;
        const result = await answers.execute({ sessionId: SESSION, ...JSON.parse(text) });
        if (result.checkpointCleared && lesson.checkpoint) { timeline.push({ event: 'cleared', at: Date.now() }); changed('answered'); setTimeout(() => { lesson.checkpoint = null; }, 600); }
        return json({ ok: true, ...result });
      }
      const file = files[url.pathname] ?? path.join(pages, /^\/assets\/[\w.-]+$/.test(url.pathname) ? url.pathname : 'index.html');
      res.setHeader('Content-Type', /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html').end(await readFile(file));
    } catch { res.writeHead(500).end(); }
  });
  await new Promise(resolve => http.listen(port, host, resolve));
  return {
    room: ROOM, port: http.address().port, relayPort: relay.port, lesson, timeline, sessions, school: () => school.readEvents(SESSION), state: () => link.state,
    answer: bank.items.find(row => row.id === 'u1-q1').answer, removals, recording, useRooms(next) { rooms = next; },
    async invite({ lasts = 600_000 } = {}) {
      const i = randomId(), s = randomId(24);
      invitations.set(i, { stored: await secretKey(s), lasts });
      return '#' + new URLSearchParams({ relay: `ws://127.0.0.1:${relay.port}/guest`, home: HOME, key: signer.key, i, s });
    },
    end: () => { for (const id of [...sessions.keys()]) gateway.revoke(id); },
    async close() { clearInterval(timer); link.stop(); await relay.close(); http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); },
  };
}
