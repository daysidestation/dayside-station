// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { exercise } from './roundTrip.jsx';
import { RouteActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import SchoolActivityHost from '../../../__app_modules/learning/school/browser/activities/SchoolActivityHost.jsx';

vi.mock('../../../__app_modules/learning/school/browser/identity/SchoolProfileContext.jsx',async original=>({
  ...await original(),useSchoolProfile:()=>({status:'ready',currentUser:null,isGuest:true}),
}));
vi.mock('../../../__app_modules/learning/school/browser/runtime/useSchoolApi.js',async original=>{
  const api = {
    openSession:async()=>({ok:true,data:{sessionId:'private-run'}}),
    answer:async()=>({ok:true,data:{correct:true}}),
  };
  return {...await original(),useSchoolApi:()=>api};
});

const bank = {id:'drill',items:[{id:'q',type:'multiple_choice',prompt:'Private prompt',choices:['private choice','other']}]};
const owner = (activityId,renderProps)=> <RouteActivity appId="school" deviceId="tv">
  {activityId && <SchoolActivityHost activityId={activityId} renderProps={renderProps}/>}
</RouteActivity>;
const show = (...args)=>({view})=>view.rerender(owner(...args));
const click = name=>({view})=>fireEvent.click(view.getByRole('button',{name}));

it('runs geography and learning probes without duplicating tasks or transmitting answers',async()=>{
  const trace=await exercise(owner('geography-drill',{bank}),[
    click(/private choice/),click(/private choice/),click('Next'),
    show('learning-probe',{module:{bank},learning:{courseId:'science'}}),
    click(/private choice/),click(/private choice/),click('Continue'),show(),
  ]);
  const phases = trace.frames.map(f=>f.activities.filter(a=>a.schema==='learning.session'));
  expect(phases.map(entries=>entries.map(e=>e.payload.phase))).toEqual([
    ['drill'],['drill'],['drill'],['complete'],['probe'],['probe'],['probe'],['complete'],[],
  ]);
  for (const i of [0,4]) {
    expect(phases[i][0].progress[0]).toMatchObject({current:0,total:1});
    expect(phases[i+3][0]).toMatchObject({id:phases[i][0].id,progress:[expect.objectContaining({current:1})]});
  }
  expect(phases[4][0].id).not.toBe(phases[0][0].id);
  expect(phases[4][0].payload).toMatchObject({courseId:'science',contentId:'drill'});
  expect(JSON.stringify(trace.wire)).not.toMatch(/private|guest/i);
  expect(trace.reconnectedIds).toEqual(trace.liveIds);
});

it('distinguishes a school selector from an open program and clears on exit',async()=>{
  const trace=await exercise(owner('subject',{subjectId:'science',shelf:{name:'Private subject',materials:[],banks:[]}}),[
    show('gratitude',{learnerName:'Private learner'}),show(),
  ]);
  expect(trace.frames[0].activities.filter(a=>a.primary)).toMatchObject([
    {schema:'navigation.browse',payload:{collectionId:'school:subject'}},
  ]);
  expect(trace.frames[1].activities.filter(a=>a.primary)).toMatchObject([
    {schema:'learning.session',payload:{courseId:'school:gratitude',phase:'open'}},
  ]);
  expect(trace.frames[2].activities.map(a=>a.schema)).toEqual(['app.running']);
  expect(JSON.stringify(trace.wire)).not.toContain('Private');
});
