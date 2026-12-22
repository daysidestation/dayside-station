import { it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { YamlWorkSessionDatastore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlWorkSessionDatastore.mjs';
import { CloseSessionOutcome } from '../../../../__app_modules/learning/school/server/application/usecases/CloseSessionOutcome.mjs';
const at = '2026-12-11T12:00:00.000Z', sessionId = 's1';
it('records at most one checkpoint outcome when two saves arrive at once', async () => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(),'sl10-close-race-'));
 try {
  const store = new YamlWorkSessionDatastore({configService:{getHouseholdPath:rel=>path.join(temp,rel)}});
  for (const event of [
    {type:'created',at,sessionId,learnerId:'kid',unitId:'starter-count-five'},
    {type:'media_dispatched',at,sessionId,dispatchId:'d1',target:'tv',contentId:'starter:school-count-five'},
    {type:'checkpoint_cleared',at,sessionId,checkpointId:'cp-10',attempts:1},
    {type:'media_completed',at,sessionId,verified:'playhead'},
  ]) await store.appendEvent(sessionId,event);
  let reads=0, release; const gate=new Promise(resolve=>{release=resolve});
  const wrap = store => new Proxy(store,{get(target,key){
    if(key==='readEvents')return async id=>{const events=await target.readEvents(id);if(++reads<=2){if(reads===2)release();await gate;}return events};
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  const sessions = wrap(store);
  const announcements=[];
  const curriculum={getUnit:async()=>({unitId:'starter-count-five',checkpointAssessment:true,checkpoints:[{id:'cp-10'}]})};
  const make=sessions=>new CloseSessionOutcome({curriculum,sessions,tokens:{},assignments:{get:async()=>({courses:[]})},grownUps:{},planProjection:{project:async()=>null},realtime:{sessionOutcomeRecorded:event=>announcements.push(event)}});
  await Promise.allSettled([make(sessions).execute({sessionId,checkpointClose:true}),make(sessions).execute({sessionId,checkpointClose:true})]);
  expect(announcements).toHaveLength(1);
  expect((await store.readEvents(sessionId)).filter(event=>event.type==='outcome_recorded')).toHaveLength(1);
 } finally { await fs.rm(temp,{recursive:true,force:true}); }
});
