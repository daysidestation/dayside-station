import { expect, it } from 'vitest';
import { activityProvider } from '../../../__app_modules/learning/instruct/server/application/ports/IActivityProvider.mjs';
import { teachingChange, teachingView } from '../../../__app_modules/learning/instruct/server/domain/Teaching.mjs';
import { pianoInstruction } from '../../../__app_modules/learning/piano/server/application/PianoInstruction.mjs';
import { schoolInstruction } from '../../../__app_modules/learning/school/server/application/SchoolInstruction.mjs';

const activity = { config: { material: { id: 'guided:sample' } } };
it.each([
  ['keyboard', pianoInstruction({ provider: 'piano.exercise' }), { type: 'preview', midi: 64 }],
  ['guided', schoolInstruction({}), { type: 'guided', operation: 'answer', value: 'sample' }],
])('%s isolates the example from the learner and resumes on a new lease', async (_, adapter, example) => {
  const provider = activityProvider(adapter);
  const move = (prior, name) => teachingChange(provider, activity, prior, { type: 'teaching', move: name });
  const owner = { teaching: move(null, 'demonstrate') };
  expect(teachingView(provider, activity, owner).teaching.moves).toEqual(['demonstrate', 'your-turn', 'watch', 'clear']);
  owner.teaching = teachingChange(provider, activity, owner.teaching, example);
  expect(owner.teaching.turn).toBe('demonstrator');
  expect(owner.teaching.preview).toBeTruthy();
  expect(await provider.dispatch({}, { turn: 'demonstrator', input: example })).toEqual({ status: 'denied' });
  expect(move(owner.teaching, 'clear')).toEqual({ turn: 'learner' });
  expect(move(owner.teaching, 'your-turn')).toEqual({ turn: 'learner' });
  expect(teachingView(provider, activity, {}).teaching.turn).toBe('learner');
  expect(teachingChange(provider, activity, owner.teaching, { type: 'check' })).toBeNull();
});

it('leaves unsupported materials alone', () => {
  const provider = activityProvider(schoolInstruction({}));
  const other = { config: { material: { id: 'cards:review' } } };
  expect(teachingView(provider, other, {})).toEqual({});
  expect(teachingChange(provider, other, null, { type: 'teaching', move: 'demonstrate' })).toBeNull();
});
