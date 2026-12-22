// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { exercise } from './roundTrip.jsx';
import { RouteActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import { MediaLessonScreen } from '../../../__app_modules/learning/school/browser/lesson/MediaLessonScreen.jsx';
import LearningContentReader from '../../../__app_modules/learning/school/browser/catalog/LearningContentReader.jsx';
import SchoolReadalong from '../../../__app_modules/learning/school/browser/lesson/SchoolReadalong.jsx';
import ScriptureSection from '../../../__app_modules/media/feed/browser/Scroll/detail/sections/ScriptureSection.jsx';
import PagedReader from '../../../__capabilities/playback/browser/player/renderers/PagedReader.jsx';
import FlowReader from '../../../__capabilities/playback/browser/player/renderers/FlowReader.jsx';
import { SupervisionHost } from '../../../__app_modules/household/supervision/browser/SupervisionHost.jsx';
import FlashcardProgram from '../../../__app_modules/learning/school/browser/Programs/Flashcards/FlashcardProgram.jsx';
import FlashcardRunner from '../../../__app_modules/learning/school/browser/flashcards/FlashcardRunner.jsx';
import QuizRunner from '../../../__app_modules/learning/school/browser/quiz/QuizRunner.jsx';
import TypingTutor from '../../../__app_modules/learning/school/browser/Typing/TypingTutor.jsx';

vi.mock('../../../__app_modules/learning/school/browser/identity/SchoolProfileContext.jsx',()=>({
  useSchoolProfile:()=>({status:'ready',currentUser:{id:'student'},isGuest:false}),
}));
vi.mock('../../../__app_modules/learning/school/browser/schoolApi.js',()=>({createSchoolApi:()=>({}),schoolApi:{
  lessonSession:async()=>({ok:true,data:{contentId:'video',learner:{id:'student'},checkpoints:[cp]}}),
  lessonPosition:async()=>({ok:true}),lessonEnded:async()=>({ok:true,data:{completed:true}}),
  openSession:async()=>({ok:true,data:{sessionId:'run'}}),answer:async()=>({ok:true,data:{correct:true}}),
}}));
vi.mock('../../../frontend/src/lib/logging/Logger.js',()=>{
  const logger={child:()=>logger,info(){},warn(){},debug(){},error(){}};
  return {default:()=>logger,getLogger:()=>logger};
});
let receive,overlay;
const cp={id:'cp',at:10,items:[{id:'q',type:'multiple_choice',prompt:'Choose',choices:['one','two']}]};
vi.mock('../../../frontend/src/hooks/useWebSocket.js',()=>({useWebSocketSubscription:(_,fn)=>{receive=fn;}}));
vi.mock('../../../__capabilities/screen-host/browser/overlays.mjs',()=>({
  useScreenOverlay:()=>({showOverlay:(_,props)=>{overlay=props;},dismissOverlay:()=>{}}),
}));
vi.mock('../../../__capabilities/playback/browser/public.mjs',async()=>({
  default:(await import('react')).forwardRef(({onProgress},ref)=>
    <button ref={ref} onClick={()=>onProgress({currentTime:0,duration:20,paused:false})}>Audio progress</button>),
}));
let access,approval;
vi.mock('../../../__app_modules/household/supervision/browser/useSupervisionAccess.js',()=>({useSupervisionAccess:()=>access}));
vi.mock('../../../__app_modules/household/supervision/browser/useApprovalRequest.js',()=>({useApprovalRequest:()=>approval}));
const host = child => <RouteActivity appId="School" deviceId="tv">{child}</RouteActivity>;
const show = child => ({view})=>view.rerender(host(child));
const click = name => ({view})=>fireEvent.click(view.getByRole('button',{name}));
const find = (frame,schema='learning.session')=>frame.activities.find(a=>a.schema===schema);
const bank = {id:'math',title:'Math',items:[{id:'1',type:'short_answer',prompt:'2+2',answer:'private answer'}]};

it('learning contract',async()=>{
  const el=document.createElement('video');
  Object.defineProperty(el,'paused',{value:false});
  el.currentTime=10;
  const trace = await exercise(host(<MediaLessonScreen lessonCelebrateMs={2000}/>),[
    ()=>receive({type:'lesson.open',sessionId:'run'}),
    ()=>{overlay.onMediaRef(el);el.dispatchEvent(new Event('playing'));},
    ()=>overlay.api.noteCheckpointDue(cp),
    ()=>overlay.api.noteCheckpointDue(null),
    ()=>overlay.onPlaybackCompleted(),()=>vi.advanceTimersByTimeAsync(2000),
    show(<LearningContentReader module={{type:'lecture_notes',moduleId:'notes',page:1}}/>),
  ]);
  const [gate,resume,end,clear,book] = trace.frames.slice(3);
  const [video,quiz] = ['video','quiz'].map(key=>find(gate).progress.find(p=>p.key===key));
  expect(video.advancing).toBe(false);
  expect(quiz.advancing).toBe(true);
  expect(find(gate).contexts).toContainEqual({schema:'attention',version:1,payload:{activityId:find(gate).id,reason:'checkpoint'}});
  expect(find(gate).audience).toBeUndefined();
  expect(find(gate).payload).toMatchObject({checkpoint:1,waitingReason:'checkpoint'});
  expect(find(resume).id).toBe(find(gate).id);
  expect(find(resume).progress.find(p=>p.key==='video').advancing).toBe(true);
  expect(find(resume).progress.some(p=>p.key==='quiz')).toBe(false);
  expect(find(end).payload.phase).toBe('complete');
  expect(find(clear)).toBeUndefined();
  expect(trace.liveIds).toContain(find(gate).id);
  expect(trace.liveIds).toEqual(trace.reconnectedIds);
  const reading=find(book,'reading.session').payload;
  expect(reading.page).toBe(1);
  expect(trace.detail.at(-1)).toContain('Reading');
  expect(trace.playingCounts.every(n=>n===0)).toBe(true);

  access={enabled:true,allowed:true,deviceId:'tv'};
  approval={status:'approved',session:{expiresAt:Date.now(),sessionId:'private'}};
  const supervised=()=> <SupervisionHost>{host(<div/>)}</SupervisionHost>;
  const observed=await exercise(supervised(),[
    ({view})=>{access={...access,allowed:false,reason:'SUPERVISION_APPROVAL_REQUIRED'};approval={status:'pending',approvalData:'private'};view.rerender(supervised());},
    ({view})=>{approval={status:'idle'};view.rerender(supervised());},
    ({view})=>view.unmount(),
  ]);
  const [allowance,publicView,blocked]=observed.frames.slice(0,3).map(f=>find(f,'supervision.session').payload);
  expect(observed.frames[0].activities.some(a=>a.schema==='app.running')).toBe(true);
  expect(observed.frames[1].activities.map(a=>a.schema)).toEqual(['supervision.session']);
  expect(allowance.remainingSeconds).toBe(0);
  expect(publicView.approvalData).toBeUndefined();
  expect(publicView.state).toBe('approval-pending');
  expect(blocked.state).toBe('blocked');
  expect(JSON.stringify(observed.wire)).not.toContain('private');
  expect(observed.frames.at(-1).activities).toEqual([]);
});

it('tracks silent readers, scripture and readalong chapter changes',async()=>{
  const trace=await exercise(host(<PagedReader contentId="book"/>),[
    show(<FlowReader contentId="strip"/>),
    show(<ScriptureSection data={{blocks:[{verse_id:42,verse:3,text:'verse text',chapter:2}]}}/>),
    show(<SchoolReadalong parts={[{id:'a',contentId:'a',title:'First'},{id:'b',contentId:'b',title:'Last',narrator:'Reader'}]}/>),
    click('Audio progress'),click('Next'),show(null),
  ]);
  const rows=trace.frames.map(f=>find(f,'reading.session')?.payload);
  expect(rows[0]).toEqual({workId:'book'});
  expect(rows[1]).toEqual({workId:'strip'});
  expect(rows[2]).toMatchObject({chapter:2,verse:3});
  expect(rows[3].chapter).toBe(1);
  expect(find(trace.frames[4],'reading.session').progress[0]).toMatchObject({current:0,total:20,advancing:true});
  expect(find(trace.frames[5],'reading.session').progress).toEqual([]);
  expect(rows[5]).toMatchObject({workId:rows[3].workId,chapter:2,narrator:'Reader'});
  expect(rows[6]).toBeUndefined();
});

it('observes quiz, both flashcard runners and typing without answers',async()=>{
  const face={blocks:[{type:'text',text:'private answer'}]};
  const deck={id:'deck',title:'Deck',cards:[{cardId:'one',front:face,back:face}]};
  const trace=await exercise(host(<QuizRunner bank={bank}/>),[
    show(<FlashcardRunner bank={bank}/>),click(/show answer/i),click(/got it/i),
    show(<FlashcardProgram descriptor={{deck,policy:{modes:['review']}}}/>),click('Show answer'),click('good'),
    show(<TypingTutor/>),()=>fireEvent.keyDown(window,{key:'z'}),
  ],{reader:{canView:()=>true,canViewItem:()=>true,canViewPerson:id=>id==='student'}});
  const rows=trace.frames.map(f=>find(f));
  expect(rows[0].payload.phase).toBe('quiz');
  expect(rows[0].audience.people[0].id).toBe('student');
  expect(rows[3].payload).toMatchObject({phase:'complete',accuracyPercent:100,cardsPerMinute:expect.any(Number)});
  expect(rows[6].payload).toMatchObject({phase:'complete',accuracyPercent:100});
  expect(rows[8].payload).toMatchObject({phase:'typing',accuracyPercent:0,wordsPerMinute:0});
  expect(JSON.stringify(trace.wire)).not.toContain('private answer');
});

it('drops denied works and courses before client replay',async()=>{
  const trace=await exercise(host(<FlowReader contentId="restricted"/>),[
    show(<QuizRunner bank={bank}/>),
  ],{reader:{canView:()=>true,canViewItem:()=>false}});
  expect(trace.wire.some(r=>find(r,'reading.session'))).toBe(true);
  expect(trace.wire.some(r=>find(r))).toBe(true);
  for (const frame of trace.frames) expect(frame.activities.map(a=>a.schema)).toEqual(['app.running']);
});

it('hides denied quiz and flashcard exercises within a visible course on replay',async()=>{
  const learning={courseId:'visible-course'};
  const face={blocks:[{type:'text',text:'private answer'}]};
  const deck={id:'deck',title:'Deck',cards:[{cardId:'one',front:face,back:face}]};
  const trace=await exercise(host(<QuizRunner bank={bank} learning={learning}/>),[
    show(<FlashcardRunner bank={{...bank,id:'drill'}} learning={learning}/>),
    show(<FlashcardProgram descriptor={{deck,learning,policy:{modes:['review']}}}/>),
  ],{reader:{canView:()=>true,canViewItem:({contentId})=>contentId===learning.courseId}});
  for (const frame of trace.frames) expect(frame.activities.map(a=>a.schema)).toEqual(['app.running']);
  const payloads=trace.wire.map(r=>find(r)?.payload).filter(Boolean);
  for (const contentId of [bank.id,'drill',deck.id]) {
    expect(payloads).toContainEqual(expect.objectContaining({courseId:learning.courseId,contentId}));
  }
});
