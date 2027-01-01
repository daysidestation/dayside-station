import { it, expect } from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createParticipantLaunchesRouter } from './participantLaunches.mjs';
function app(service,role='parent'){const app=express();app.use(express.json());app.use((req,_res,next)=>{if(role) req.user={sub:'alice',roles:[role]};next();});app.use('/launches',createParticipantLaunchesRouter({householdId:'home',service,logger:{info(){},warn(){},error(){}}}));return app;}
it('dispatches full inspect options with server-derived viewer',async()=>{let seen;const options={schema:'participant-launch-options/v1',ready:true,confirmation:'required',choices:[],participant_summary:[],consumer_summary:{schema:'summary',data:{}}};const res=await request(app({inspect:async input=>{seen=input;return options;}})).post('/launches/inspect').send({ref:{provider:'agenda',ref:'opaque'},action:'open'});expect(res.body).toEqual(options);expect(seen.viewer).toMatchObject({role:'host',participant_id:'alice',householdId:'home'});});
it('delegates consumer authority and rejects viewer injection',async()=>{const service={begin:async({viewer})=>{if(viewer.role!=='host') throw Object.assign(new Error('denied'),{code:'authorization_denied'});}};expect((await request(app(service,'member')).post('/launches/begin').send({})).status).toBe(404);expect((await request(app({})).post('/launches/inspect').send({action:'open',viewer:{role:'host'}})).status).toBe(422);});
it('translates authorization and request conflicts',async()=>{const fail=code=>async()=>{throw Object.assign(new Error(code),{code});}; expect((await request(app({inspect:fail('authorization_denied')})).post('/launches/inspect').send({action:'open',ref:{}})).status).toBe(404);expect((await request(app({begin:fail('idempotency_conflict')})).post('/launches/begin').send({action:'open',ref:{},requestId:'r',intent:'new'})).status).toBe(409);});
it('returns field-addressed semantic errors',async()=>{const service={inspect:async()=>{throw Object.assign(new Error('Select people'),{code:'participant_context_required',field:'selector.keys'});}};const res=await request(app(service)).post('/launches/inspect').send({action:'open',ref:{}});expect(res).toMatchObject({status:422,body:{errors:[{field:'selector.keys',message:'Select people'}]}});});
it('makes describe and inspect read-only through the real service',async()=>{
 const {MemoryLaunchRepository,LaunchContext,ItemTypeRegistry}=await import('../participant-launch.mjs');
 let writes=0, resolved=0;const target={kind:'app',appId:'sample',participantConsumer:{id:'sample',version:1}};
 const consumer={id:'sample',version:1,targets:[{action:'open',kind:'app',appId:'sample'}],describe:()=>({participantRequirement:'optional',minParticipants:0,maxParticipants:5,selectorSupport:['all']}),prepareSetup:async()=>{writes++;},begin:async()=>{writes++;}};
 const registry=new ItemTypeRegistry();registry.register({consumer});const service=new LaunchContext({repository:new MemoryLaunchRepository(),registry,resolveDirectTarget:async({target:t,viewer})=>{resolved++;expect(viewer.householdId).toBe('home');return t;},logger:{info(){}}});
 const described=await request(app(service)).post('/launches/describe').send({target,action:'open'});expect(described).toMatchObject({status:200,body:{participantRequirement:'optional',consumer:{id:'sample',version:1}}});
 const inspected=await request(app(service)).post('/launches/inspect').send({target,action:'open'});expect(inspected).toMatchObject({status:200,body:{schema:'participant-launch-options/v1',ready:true,passthrough:true,choices:[]}});expect(resolved).toBe(2);expect(writes).toBe(0);
});
it('rejects invalid describe inputs before resolving a target',async()=>{const {MemoryLaunchRepository,LaunchContext,ItemTypeRegistry}=await import('../participant-launch.mjs');let calls=0;const service=new LaunchContext({repository:new MemoryLaunchRepository(),registry:new ItemTypeRegistry(),resolveDirectTarget:async()=>{calls++;return null;},logger:{info(){}}});const response=await request(app(service)).post('/launches/describe').send({action:'delete'});expect(response.status).toBe(422);expect(calls).toBe(0);});
it('marks read-only responses as non-cacheable',async()=>{const response=await request(app({describe:async()=>({participantRequirement:'required'})})).post('/launches/describe').send({action:'open',target:{kind:'app'}});expect(response.headers['cache-control']).toBe('no-store');});
it('reports unavailable launch service on a mounted endpoint',async()=>{expect(await request(app(null)).post('/launches/inspect').send({action:'open',ref:{}})).toMatchObject({status:503,body:{code:'feature_unavailable'}});});

it('does not turn a foreign household token into installed-household authority',async()=>{
 let called=false;const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'alice',hid:'other',roles:['parent']};next();});
 app.use('/launches',createParticipantLaunchesRouter({householdId:'home',service:{describe:async()=>{called=true;return null;}},logger:{info(){},warn(){},error(){}}}));
 expect((await request(app).post('/launches/describe').send({action:'open',target:{kind:'app'}})).status).toBe(404);expect(called).toBe(false);
});

it('accepts a launch completion and logs only its launch id (no-op until the launch context completes launches)',async()=>{
 const lines=[];const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'alice',roles:['parent']};next();});
 app.use('/launches',createParticipantLaunchesRouter({householdId:'home',service:{},logger:{info:(event,fields)=>lines.push([event,fields]),warn(){},error(){}}}));
 const res=await request(app).post('/launches/complete').send({launch_id:'pl_1',result:{schema:'secret-result/v1',data:{score:9}}});
 expect(res).toMatchObject({status:202,body:{accepted:true}});
 expect(lines).toEqual([['participant.launch.complete_received',{launchId:'pl_1'}]]);
 expect(JSON.stringify(lines)).not.toContain('score');
});
it('refuses a completion without a launch id, and an unknown field',async()=>{
 expect((await request(app({})).post('/launches/complete').send({result:{}})).status).toBe(422);
 expect((await request(app({})).post('/launches/complete').send({launch_id:''})).status).toBe(422);
 expect((await request(app({})).post('/launches/complete').send({launch_id:'pl_1',extra:1})).status).toBe(422);
});
it('refuses a completion from an unauthenticated caller',async()=>{expect((await request(app({},null)).post('/launches/complete').send({launch_id:'pl_1'})).status).toBe(401);});
it('refuses a malformed or oversized launch id and logs it only truncated',async()=>{
 const lines=[];const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'alice',roles:['parent']};next();});
 app.use('/launches',createParticipantLaunchesRouter({householdId:'home',service:{},logger:{info:(event,fields)=>lines.push(['info',event,fields]),warn:(event,fields)=>lines.push(['warn',event,fields]),error(){}}}));
 const long='x'.repeat(5000);
 expect((await request(app).post('/launches/complete').send({launch_id:long})).status).toBe(422);
 expect((await request(app).post('/launches/complete').send({launch_id:'bad id\n<script>'})).status).toBe(422);
 expect((await request(app).post('/launches/complete').send({launch_id:42})).status).toBe(422);
 expect(lines.filter(([level])=>level==='info')).toEqual([]);
 const rejected=lines.filter(([,event])=>event==='participant.launch.complete_rejected');
 expect(rejected).toEqual([['warn','participant.launch.complete_rejected',{launchId:'x'.repeat(32),length:5000}],['warn','participant.launch.complete_rejected',{launchId:'bad id\n<script>',length:15}]]);
 expect(JSON.stringify(lines)).not.toContain('x'.repeat(33));
});
