import {it, expect} from 'vitest';
import { guidedAgendaEntries } from './assignedProgramPlan.mjs';
import { GuidedLessonProgramLauncher } from './GuidedLessonProgramLauncher.mjs';
const lesson = {programId:'guided-lesson',courseId:'review',subject:'language',replacesUntilComplete:['flashcards:deck','sentence-ladder:sentences']};
const entries = ['flashcards:deck','sentence-ladder:sentences','guided-lesson:review','flashcards:other'].map(unitId => {
  const [program,programInstance] = unitId.split(':');
  return {unitId,program,programInstance,subject:'language'};
});
const show = status => guidedAgendaEntries(entries,{programs:[lesson]},[ {programId:lesson.programId,programInstance:lesson.courseId,status} ]).map(e=>e.unitId);
it('pauses only selected ladders through a daily stop, resuming after the last available page', async()=>{
  const location = {book:'Workbook',page:1};
  const targets = [{status:'pending',pendingMedia:'track-9',location},{status:'help',location}];
  const service = {scope:async()=>({}),report:async()=>({targets,done:true,issues:[],activeMs:0})};
  const launcher = new GuidedLessonProgramLauncher({service});
  const status = () => launcher.status({userId:'learner',programInstance:'review'});
  expect(show(await status())).toEqual(['guided-lesson:review','flashcards:other']);
  targets[1].status='written';
  expect(show(await status())).toEqual(['flashcards:deck','sentence-ladder:sentences','flashcards:other']);
  expect(show({error:true})).toEqual(['flashcards:deck','sentence-ladder:sentences','flashcards:other']);
});
it('names the next page and counts finished pages for the paper card', async () => {
  const at = (page, status, lessonId = 'l3') => ({
    id: 'p' + page + status, lessonId, status, location: { book: 'Workbook', page, exercise: 1, part: 1 },
  });
  const targets = [at(24, 'written'), at(24, 'oral'), at(25, 'open'), at(26, 'open', 'l4')];
  const service = {
    scope: async () => ({}),
    report: async () => ({
      title: 'Korean review', lessons: [{ id: 'l3', title: 'Feelings' }, { id: 'l4', title: 'Worries' }],
      next: targets[2].id, targets, done: false, issues: [], activeMs: 0,
    }),
  };
  const status = await new GuidedLessonProgramLauncher({ service }).status({ userId: 'learner', programInstance: 'review' });
  expect(status.description).toBe('Open your Workbook to page 25.');
  expect(status.context).toEqual({ course: { id: 'review', title: 'Korean review' }, unit: { id: 'l3', title: 'Feelings' } });
  expect(status.progress).toHaveLength(1);
  expect(status.progress[0]).toMatchObject({ scope: 'course', label: 'Pages', measures: 'page', completed: 1, total: 3 });
});
