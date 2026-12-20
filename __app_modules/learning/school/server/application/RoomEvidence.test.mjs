import { RunRoom } from '../../../../../__capabilities/learning/server/application/RunRoom.mjs';
import { it, expect, vi } from 'vitest';
import { createLearning } from '../../../../../__capabilities/learning/server/composition.mjs';
import { validateLearningEvidence } from '../domain/progress/index.mjs';
import { lessonAssignment } from './LessonAssignment.mjs';
import { workbookPresentation } from './WorkbookPresentation.mjs';
import { roomEvidence } from './RoomEvidence.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scope = { learnerId: 'pupil', courseId: 'course' };
const question = {
  id: 'q',
  use: 'choice@1',
  with: { prompt: 'Which?', options: ['A', 'B'] },
  response: 'each',
  graded: true,
  answerKey: 1,
};
const lesson = { id: 'abc', objective: 'Choose', beats: [question, { ...question, id: 'gone' }] };
const rules = [{ beatId: 'q', skill: 'reading' }];
it('projects ordered workbook references without hints, reports missing and incompatible steps', () => {
  const course = {
    id: 'course',
    revision: 'v',
    steps: [
      {
        lessonId: 'u',
        id: 's',
        items: [
          { id: 'i', prompt: 'Example', answer: 'a', hint: 'secret' },
          { id: 'j', prompt: 'Pick', answer: 'b', decoys: ['a'] },
        ],
      },
      { lessonId: 'u', id: 'generated' },
    ],
    journey: [],
  };
  const provider = workbookPresentation(course);
  const sequence = ['u/s/j', 'u/s/i'];
  const draft = provider.select('abc', sequence, 'v');
  expect(draft.beats.map((b) => b.use)).toEqual(['choice@1', 'text@1']);
  expect(draft.source.sequence).toEqual(sequence);
  expect(JSON.stringify(draft)).not.toContain('secret');
  expect(() => provider.select('abc', ['unknown'], 'v')).toThrow();
  expect(() => provider.select('abc', sequence, 'old')).toThrow();
  expect(provider.issues).toContain('u/generated');
});
it('does not deliver unverified, guest or anonymous votes', async () => {
  const appendEvidence = vi.fn();
  const sink = roomEvidence({ appendEvidence });
  const event = {
    lesson,
    beat: question,
    poll: { attributed: true, results: [{ participantId: 'pupil', choice: 1 }] },
    roster: { participants: [{ participant_id: 'pupil', identity: { kind: 'user', id: 'pupil' } }] },
  };
  await sink(event);
  const policy = {
    ...scope,
    learners: ['pupil'],
    rules,
    lessonId: lesson.id,
    revision: lesson.revision,
  };
  await sink({ ...event, policy, poll: { ...event.poll, attributed: false } });
  await sink({
    ...event,
    policy,
    roster: { participants: [{ participant_id: 'pupil', identity: { kind: 'guest', id: 'pupil' } }] },
  });
  expect(appendEvidence).not.toHaveBeenCalled();
});
it('pins verified attempts across explicit adoption and retries the committed close before reveal', async ({
  onTestFinished,
}) => {
  const rootDir = mkdtempSync(join(tmpdir(), 'exchange-'));
  onTestFinished(() => rmSync(rootDir, { recursive: true, force: true }));
  const learning = createLearning({ rootDir });
  const publish = async (doc, n) => {
    await learning.lessons.saveDraft(doc, n);
    await learning.lessons.publish(doc.id, n + 1, { id: 'teacher', roles: ['parent'] });
  };
  await publish({ ...lesson, beats: lesson.beats.map((b) => ({ ...b, graded: undefined })) }, 0);
  let saved,
    enrolled = true;
  const appendEvidence = vi.fn().mockRejectedValueOnce(Error('lost'));
  const app = lessonAssignment({
    learning,
    assignment: () => enrolled,
    store: {
      read: () => saved,
      write: (_, value) => {
        saved = value;
      },
    },
    evidence: roomEvidence({ appendEvidence }),
  });
  const input = { ...scope, lessonId: 'abc' };
  await app.adopt(input, { revision: 1, rules });
  enrolled = false;
  await expect(app.start(input, 1)).rejects.toThrow();
  enrolled = true;
  await expect(app.start(input, 1)).rejects.toThrow();
  const stale = saved.mappingVersion;
  await app.adopt(input, { revision: 1, rules: [{ beatId: 'q', skill: 'new' }] });
  await expect(app.start(input, 1, undefined, stale)).rejects.toThrow();
  let view = await app.start(input, 1, undefined, saved.mappingVersion);
  await publish({ ...lesson, beats: [{ ...question, answerKey: 0 }] }, 1);
  const review = await app.review(input);
  expect(review.removed).toEqual(['gone']);
  expect(review.changed).toEqual(['q']);
  expect(saved.revision).toBe(1);
  await app.adopt(input, { revision: 2, rules });
  const send = async (type) =>
    (view = await app.command(scope, view.id, {
      type,
      revision: view.revision,
      commandId: type,
      pollId: view.poll?.id,
      choice: 1,
    }));
  await expect(send('claim')).rejects.toThrow();
  await expect(send('mode')).rejects.toThrow();
  await send('open');
  await send('vote');
  await expect(send('close')).rejects.toThrow();
  await send('close');
  expect(view.poll.status).toBe('closed');
  expect(appendEvidence).toHaveBeenCalledTimes(2);
  const row = appendEvidence.mock.calls[0][0];
  expect(row).toEqual(appendEvidence.mock.calls[1][0]);
  expect(validateLearningEvidence(row).errors).toEqual([]);
  expect(row.activity.assessmentId).toBe('abc@1');
  expect(row.measures.correct).toBe(1);
  await expect(
    app.command({ ...scope, learnerId: 'other' }, view.id, { type: 'end' }),
  ).rejects.toThrow();
});

it('filters protected answers from every projected prompt, example and option', () => {
  const book = workbookPresentation({
    revision: 'v',
    steps: [
      {
        lessonId: 'u',
        id: 's',
        examples: [{ ko: 'normal', gloss: 'analogue' }],
        items: [
          { id: 'a', prompt: 'secret', answer: 'a' },
          { id: 'b', prompt: 'Choose', answer: 'analogue', decoys: ['b'] },
          { id: 'c', prompt: 'Choose', answer: 'c', decoys: ['alternate'] },
        ],
        checkpoint: { prompt: 'Choose', answer: 'd', decoys: ['secret'] },
      },
    ],
    journey: [
      {
        lessonId: 'u',
        id: 'target',
        answer: 'secret',
        accept: ['alternate'],
        analogue: { answer: 'analogue' },
        prompt: ['ana', 'logue'],
      },
    ],
  });
  expect(book.items).toEqual([]);
  expect(book.issues).toEqual([
    'u/s/example/0',
    'u/s/a',
    'u/s/b',
    'u/s/c',
    'u/s/checkpoint/0',
    'u/target',
  ]);
});

it('never submits attributed family answers to School, even with a graded publication', async () => {
  const evidence = vi.fn();
  let state;
  const runner = new RunRoom({
    evidence,
    clock: () => 1,
    content: () => lesson,
    roster: () => ({
      bindings: { pad: 'pupil' },
      participants: [{ participant_id: 'pupil', identity: { kind: 'user', id: 'pupil' } }],
    }),
    storage: {
      load: () => state,
      save: (room) => {
        state = room;
        return true;
      },
    },
  });
  let view = await runner.start({ id: 'family', mode: 'named' });
  for (const type of ['open', 'vote', 'close', 'reveal'])
    view = await runner.execute('family', {
      type,
      commandId: type,
      revision: view.revision,
      pollId: view.poll?.id,
      deviceId: 'pad',
      choice: 1,
    });
  expect(view.poll.results[0].correct).toBe(true);
  expect(evidence).not.toHaveBeenCalled();
});
