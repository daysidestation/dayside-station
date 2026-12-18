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
  const targets = [{status:'pending',pendingMedia:'track-9'},{status:'help'}];
  const service = {scope:async()=>({}),report:async()=>({targets,done:true,issues:[],activeMs:0})};
  const launcher = new GuidedLessonProgramLauncher({service});
  const status = () => launcher.status({userId:'learner',programInstance:'review'});
  expect(show(await status())).toEqual(['guided-lesson:review','flashcards:other']);
  targets[1].status='written';
  expect(show(await status())).toEqual(['flashcards:deck','sentence-ladder:sentences','flashcards:other']);
  expect(show({error:true})).toEqual(['flashcards:deck','sentence-ladder:sentences','flashcards:other']);
});
