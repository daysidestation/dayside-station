import { it, expect, vi } from 'vitest';
import { SessionStore } from './SessionStore.mjs';

const lesson = {
  sessionId: 'lesson', ownerId: 'adult', householdId: 'home', participantId: 'sam', mode: 'supervised',
  state: 'ready', revision: 1, pending: null, cursor: { activity: 0, cue: 0 }, runs: [{ slotId: 'prompt' }],
  attempts: [], decisions: [], evidence: [],
  plan: { id: 'manual', title: 'Local lesson', activities: [
    { provider: 'instruct.prompt', config: { instructions: 'Practice' }, slotId: 'prompt' },
  ] },
};

function fixture(raw) {
  const io = {
    ensureDir: vi.fn(),
    readTextFromPath() {
      if (raw instanceof Error) throw raw;
      return raw;
    },
    writeFileAtomic: vi.fn((_, value) => { raw = value; }),
  };
  return { io, store: new SessionStore({ path: 'sample/sessions', io, lock: async () => ({ release() {} }) }) };
}

it('only creates missing session storage, atomically, and refuses stale replacements', async () => {
  const { io, store } = fixture(Object.assign(new Error(), { code: 'ENOENT' }));
  expect(await store.list()).toEqual([]);
  await store.save(lesson);
  expect(await store.read('lesson')).toEqual(lesson);
  await expect(store.save(lesson)).rejects.toMatchObject({ code: 'enrollment_conflict' });
  expect(io.writeFileAtomic).toHaveBeenCalledOnce();
});

it.each([
  ['unreadable', Object.assign(new Error(), { code: 'EACCES' })],
  ['malformed', '['],
  ['corrupt', '[{}]'],
  ['foreign receipt key', JSON.stringify([{ ...lesson, pending: {
    key: 'other:tap', id: 'tap', actorId: 'adult', action: 'start', fingerprint: 'sample',
  } }])],
  ['unearned completion', JSON.stringify([{ ...lesson, state: 'completed' }])],
  ['unearned cursor', JSON.stringify([{ ...lesson, cursor: { activity: 0, cue: 1 } }])],
])('leaves %s session records untouched', async (_, raw) => {
  const { io, store } = fixture(raw);
  await expect(store.save(lesson)).rejects.toMatchObject({ name: 'InfrastructureError' });
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
});
