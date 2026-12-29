import { tmpdir } from 'node:os';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InstructApp, lessonProtocol } from './InstructApp.jsx';
import { createTempDir, deleteDir, readTextFromPath } from '#system/utils/FileIO.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createInstruct } from '#composition/instruct.mjs';

const day = Date.parse('2026-11-02T12:00Z');
const householdId = 'sample';
const identity = {
  householdId, actor: { kind: 'account', id: 'adult' }, session: { id: 'sid' },
  membership: { householdId, accountId: 'adult', personId: 'coach', ageClass: 'adult', active: true, roles: ['admin'] },
  evidence: [{ kind: 'session', ref: 'sid', expiresAt: day + 30 * 86400000 }],
};
const scale = key => ({ material: { owner: 'piano', id: 'scale-' + key, revision: '1' } });
const draft = { id: 'scales', title: 'Monday practice', activities: [{
  slotId: 'warmup', provider: 'piano.exercise', selection: 'next', progression: 'mastery',
  config: scale('C'), alternatives: [scale('D'), scale('E')],
}] };
const term = { calendar: { kind: 'weekly', timezone: 'UTC', meeting_day: 'monday', rollover: '03:00' },
  range: { from: '2026-11-02', count: 12 } };

async function household(onTestFinished) {
  const dir = await createTempDir(tmpdir() + '/instruct-journey-');
  onTestFinished(() => deleteDir(dir));
  const runPath = dir + '/runs.json';
  const sessionPath = dir + '/sessions.json';
  const attempts = new Map();
  let now = day;
  const install = (account = identity) => {
    const protocols = new Map();
    const { router, sessions } = createInstruct({
      eventBus: { registerPrivateProtocol: (name, handler) => protocols.set(name, handler) },
      householdId, clock: () => now, programPath: dir + '/library.json', sessionPath, runPath,
      scopedAuth: {
        catalog: createFoundationActionCatalog(), routes: { isCurrent: () => true }, sessionStore: { resolve: () => true },
        accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) },
      },
      schoolLearnerDirectory: { listLearners: () => [{ id: 'a', name: 'Learner A' }, { id: 'b', name: 'Learner B' }] },
      schoolReads: { materials: async () => [] },
      pianoAttemptStore: {
        save(user_id, row) {
          expect(attempts.has(row.attempt_id)).toBe(false);
          const saved = { ...row, user_id };
          attempts.set(row.attempt_id, saved);
          return saved;
        },
        get: (user, id) => attempts.get(id)?.user_id === user ? attempts.get(id) : null,
      },
    });
    const app = express();
    app.use(express.json());
    app.use('/api/v1/instruct', (req, res, next) => {
      req.householdId = householdId;
      req.authIdentity = account;
      next();
    }, router);
    const get = async path => (await request(app).get('/api/v1/instruct/' + path).expect(200)).body;
    const post = async (path, input) => (await request(app).post('/api/v1/instruct/' + path)
      .set('Sec-Fetch-Site', 'same-origin').send(input).expect(200)).body;
    return { app, sessions, get, post, connect: protocols.get(lessonProtocol) };
  };
  return { install, attempts, nextWeek: () => { now += 7 * 86400000; },
    runs: () => JSON.parse(readTextFromPath(runPath)), lessons: () => JSON.parse(readTextFromPath(sessionPath)) };
}

it('completes the two-learner scenario', async ({ onTestFinished }) => {
  const sample = await household(onTestFinished);
  const { get, post, sessions } = sample.install();
  const { programRef: ref } = await post('library/publish', { draft, expectedRevision: 0 });
  await post('library/adopt', { ref, expectedRevision: 1 });
  const preview = await post('library/preview', { ref, term });
  expect(preview.term.occurrences).toHaveLength(12);
  expect((await get('enrollments')).runs).toEqual([]);
  for (const participantId of ['a', 'b']) await post('enrollments/enroll', { participantId, ref, term });

  // Use the provider's own assessment and receipt lookup. Only its storage
  // and the physical key presses are supplied by the fixture.
  async function play(learner, notes, demo = false) {
    const { runs } = await get('enrollments');
    const run = runs.find(row => row.participantId === learner);
    const { assignmentId } = run.entries.find(row => row.state === 'ready');
    const { sessionId } = await post('sessions', { assignmentId, mode: 'instructor-led', expectedRevision: run.revision });
    const ctx = { identity, householdId, endpointId: 'desk' };
    const { generation } = await sessions.acquire(ctx, sessionId);
    let sequence = 0;
    const send = async (action, input) => {
      sequence++;
      const command = { sessionId, generation, action, sequence, revision: sequence, id: 'tap-' + sequence, ...(input && { input }) };
      const receipt = await sessions.direct(ctx, command);
      expect(receipt.status).toBe('accepted');
      if (input?.type === 'check') expect(await sessions.direct(ctx, command)).toEqual(receipt);
    };
    await send('start');
    if (demo) {
      await send('activity', { type: 'demo' });
      await send('activity', { type: 'practice' });
      expect(sample.attempts.size).toBe(0);
      expect(sample.runs().every(row => !row.decisions?.length)).toBe(true);
    }
    await send('activity', { type: 'check', source: 'student', notes });
    await send('finish');
    return assignmentId;
  }
  const cMajor = [60, 62, 64, 65, 67, 69, 71, 72];
  const first = await play('a', cMajor, true);
  const held = await play('b', [60, 62]);
  expect((await get('reviews')).items).toMatchObject([{ participantId: 'b', key: held, policy: 'mastery' }]);
  const original = sample.runs().find(run => run.participantId === 'a').frozen[first];

  const edited = { ...draft, title: 'New term', activities: [{ ...draft.activities[0], config: scale('F') }] };
  const published = await post('library/publish', { draft: edited, expectedRevision: 2 });
  expect(published.programRef.revision).toBe(2);
  await post('library/adopt', { ref: published.programRef, expectedRevision: published.revision });
  sample.nextWeek();
  await play('a', [62, 64, 66, 67, 69, 71, 73, 74]);
  await play('b', cMajor);
  expect(sample.attempts.size).toBe(4);

  // Recreate composition over the same stores. Release the third week
  // from confirmed progress, independent of the newly adopted revision.
  sample.nextWeek();
  const restarted = sample.install();
  expect((await restarted.get('library')).programs[0].adoptedRevision).toBe(2);
  const { runs } = await restarted.get('enrollments');
  const next = learner => runs.find(run => run.participantId === learner).entries[2].rows[0].config.material.id;
  expect(next('a')).toBe('scale-E');
  expect(next('b')).toBe('scale-D');
  const history = sample.runs();
  const learnerA = history.find(run => run.participantId === 'a');
  const learnerB = history.find(run => run.participantId === 'b');
  expect(learnerA.cursors['scales:warmup'].position).toBe(2);
  expect(learnerB.cursors['scales:warmup'].position).toBe(1);
  expect(learnerA.frozen[first]).toEqual(original);
  expect(learnerA.frozen[first].plan.revision).toBe(1);
  expect(learnerB.decisions.map(item => item.credit)).toEqual([false, true]);
  expect(learnerB.decisions[0].stepKey).toBe(learnerB.decisions[1].stepKey);
});

// Bridge the real Live component to the registered private lesson protocol.
// The test owns both ends and never opens a network WebSocket.
function mountLive({ get, post, connect }, endpointId) {
  const api = {
    sessions: () => get('sessions'),
    openSession: input => post('sessions', input),
    lessonSocket() {
      const socket = {
        readyState: 1,
        send: json => connection.receive(JSON.parse(json)),
        close() { this.readyState = 3; connection.close(); },
      };
      const connection = connect({
        identity, endpointId, current: () => socket.readyState === 1,
        send: frame => socket.onmessage({ data: JSON.stringify(frame) }),
        deny: () => socket.onclose({ code: 1008 }),
      });
      queueMicrotask(() => socket.onopen());
      return socket;
    },
  };
  return render(<MemoryRouter initialEntries={['/instruct?view=live']}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <InstructApp api={api} />
  </MemoryRouter>);
}

it('recovers an unscheduled lesson in Live and rejects a guest with its session ID', async ({ onTestFinished }) => {
  const sample = await household(onTestFinished);
  const click = async name => {
    const button = await screen.findByRole('button', { name });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
  };
  const desktop = mountLive(sample.install(), 'desk');
  const instructions = 'Clap four beats, then repeat quietly.';
  fireEvent.change(await screen.findByLabelText('Instructions'), { target: { value: instructions } });
  await click('Prepare lesson');
  await click('Take control');
  await click('Start');
  await click('Repeat');
  await click('Hold');
  await screen.findByRole('button', { name: 'Resume' });
  desktop.unmount();
  const [{ sessionId }] = sample.lessons();

  const guest = { householdId, actor: { kind: 'guest', id: 'visitor' } };
  const { app, connect } = sample.install(guest);
  await request(app).get('/api/v1/instruct/sessions').expect(403, { error: 'Access denied' });
  const deny = vi.fn(), send = vi.fn();
  const observer = connect({ identity: guest, endpointId: 'guest', current: () => true, deny, send });
  await observer.receive({ type: 'observe', sessionId });
  expect(deny).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  observer.close();

  const restarted = sample.install();
  mountLive(restarted, 'phone');
  fireEvent.click(await screen.findByRole('link', { name: 'Local lesson' }));
  await screen.findByText(instructions);
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
  await click('Take control');
  await click('Resume');
  await click('Finish');
  await screen.findByText(/Lesson finished/);
  expect((await restarted.get('sessions')).sessions).toEqual([]);
  expect((await restarted.get('enrollments')).runs).toEqual([]);
  const lessons = sample.lessons();
  expect(lessons).toHaveLength(1);
  const [standalone] = lessons;
  expect(standalone).toMatchObject({ sessionId, state: 'completed', attempts: [], evidence: [] });
  expect(standalone.schedule).toBeUndefined();
  expect(standalone.assignmentId).toBeUndefined();
  expect(standalone.decisions.map(item => item.action)).toEqual(['start', 'repeat', 'hold', 'resume', 'finish']);
});
