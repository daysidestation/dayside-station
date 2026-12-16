import {it,expect,vi} from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {installParticipantRuntime} from './installedRuntime.mjs';

// Agenda series are created in their series file: creation needs the household timezone, and
// items are added by series command (the program's own add-row is refused planner_series). At the
// fixed test clock (2026-11-17T00:00Z, before the 03:00 rollover) the current Monday meeting is 2026-11-16.
const programConfig=dir=>({getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir,getHouseholdTimezone:()=>'UTC'});
const CURRENT='2026-11-16';
/** Adds `items` (series items, on every date from the current meeting on) to series `s` in one op. */
const addItems=(app,opId,items)=>request(app).post('/agendas/s/commands').send({op_id:opId,commands:items.map(item=>({aggregate:'series',type:'addItem',item:{availability:{span:{from:CURRENT}}, ...item},placement:{section:'main'}}))});

it('installs shared participant and agenda routes and the agenda source', async () => {
 const dir=mkdtempSync(join(tmpdir(),'installed-agenda-'));
 try {
  const sources=[];const logger={info(){},warn(){},error(){}};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir},peopleDirectory:{resolve:()=>null,list:()=>[],revision:()=>0},contentRegistry:{register:source=>sources.push(source)},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/api/v1/participant-launches',runtime.participantRouter);app.use('/api/v1/admin/content/agendas',runtime.agenda.adminRouter);app.use('/api/v1/admin/people',runtime.peopleRouter);
  expect((await request(app).get('/api/v1/admin/content/agendas')).status).toBe(200);
  expect((await request(app).get('/api/v1/admin/people')).status).toBe(200);
  expect((await request(app).post('/api/v1/participant-launches/describe').send({action:'open',target:{kind:'authored-action',value:'unknown'}})).status).toBe(422);
  expect(sources.map(s=>s.source)).toEqual(['agenda']);
  expect(()=>runtime.registry.register({consumer:runtime.registry.get({id:'party-games',version:1})})).toThrow();
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('describes a known ordinary app without participant registration', async () => {
 const dir=mkdtempSync(join(tmpdir(),'installed-agenda-'));
 try {
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir},peopleDirectory:{resolve:()=>null},contentRegistry:{register(){}},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger:{info(){},warn(){},error(){}}});
  const result=await runtime.service.describe({action:'open',target:{kind:'authored-action',value:'webcam'},viewer:{participant_id:'host',householdId:'h',role:'host'}});
  expect(result).toBeNull();
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('mounts installed routers through the real v1 and admin router composition', async () => {
 const {createApiRouter}=await import('../../4_api/v1/routers/api.mjs');
 const {createAdminRouter}=await import('../../4_api/v1/routers/admin/index.mjs');
 const dir=mkdtempSync(join(tmpdir(),'installed-agenda-'));
 try {
  const logger={info(){},warn(){},error(){},debug(){},child(){return this;}};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir},peopleDirectory:{resolve:()=>null,list:()=>[],revision:()=>0},contentRegistry:{register(){}},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger});
  const admin=createAdminRouter({logger,listManagementService:{},yamlConfigFileService:{},appsConfigService:{},schedulerAdminService:{},integrationsQueryService:{},householdAdminService:{},adminImageService:{},adminArtService:{listWorks(){},patchWork(){}},agendaRouter:runtime.agenda.adminRouter,peopleRouter:runtime.peopleRouter});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/api/v1',createApiRouter({safeConfig:{},routers:{admin,participantLaunches:runtime.participantRouter},logger}));
  expect((await request(app).get('/api/v1/admin/content/agendas')).status).toBe(200);
  expect((await request(app).get('/api/v1/admin/people')).status).toBe(200);
  expect((await request(app).post('/api/v1/participant-launches/describe').send({action:'open',target:{kind:'authored-action',value:'webcam'}})).status).toBe(200);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('exposes the installed Agenda source through the real list router while preserving anonymous lists', async () => {
 const {ContentSourceRegistry}=await import('../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs');
 const {RegistryContentCatalogGateway}=await import('../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs');
 const {ListBrowseService}=await import('../../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs');
 const {createListRouter}=await import('../../../../__capabilities/content-catalog/server/api/list.mjs');
 const dir=mkdtempSync(join(tmpdir(),'installed-agenda-'));
 try {
  const logger={info(){},warn(){},error(){}};const registry=new ContentSourceRegistry();
  registry.register({source:'ordinary',prefixes:[],getItem:async()=>null,getList:async()=>({id:'ordinary:test',title:'Ordinary',items:[]})});
  const runtime=installParticipantRuntime({enabled:true,configService:programConfig(dir),peopleDirectory:{resolve:()=>null},contentRegistry:registry,contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger,clock:()=>new Date('2026-11-17T00:00:00Z')});
  const gateway=new RegistryContentCatalogGateway({registry});const browse=new ListBrowseService({contentCatalog:gateway,contentIdResolver:{resolve:id=>gateway.resolve(id)}});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{if(req.get('x-test-auth')) req.user={sub:'host',roles:['parent']};next();});
  app.use('/api/v1/admin/content/agendas',runtime.agenda.adminRouter);
  app.use('/api/v1/list',createListRouter({listBrowse:browse,viewerForRequest:req=>req.user?{participant_id:req.user.sub,householdId:'h',role:'host'}:null,logger}));
  expect((await request(app).post('/api/v1/admin/content/agendas').set('x-test-auth','yes').send({title:'Together',meeting_day:'monday',series_id:'s'})).status).toBe(201);
  const ordinary=await request(app).get('/api/v1/list/ordinary/test');expect(ordinary.status).toBe(200);expect(ordinary.body.title).toBe('test');
  const anonymous=await request(app).get('/api/v1/list/agenda/s');expect(anonymous.status).toBe(401);
  const authorized=await request(app).get('/api/v1/list/agenda/s').set('x-test-auth','yes').set('X-Dayside-Participant-Launch-Version','1');
  // A new series has no items yet: the screen gets the no-list notice and the way to past weeks.
  expect(authorized.status).toBe(200);expect(authorized.body.notice).toBe('No list is available.');expect(authorized.headers['cache-control']).toBe('private, no-store');
  expect(runtime.agenda.contentAdapter.getCapabilities()).toEqual(['listable']);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('uses one live ownership decision for legacy list reads and writes', async () => {
 const {AgendaResourceAliases}=await import('../../../../__app_modules/household/agenda/server/composition.mjs');
 const {createAdminContentRouter}=await import('../../../../__capabilities/content-catalog/server/api/admin/content.mjs');
 const {createListRouter}=await import('../../../../__capabilities/content-catalog/server/api/list.mjs');
 let owned=false,writes=0;
 const aliases=new AgendaResourceAliases({registrations:[{kind:'menu',id:'fhe',owner:'agenda',canonicalContentId:'agenda:fhe',adminUrl:'/admin/content/agendas/fhe'}],authority:()=>{if(owned==='bad')throw Error('authority');return owned;}});
 const browse={browse:async args=>({kind:'found',items:[],compoundId:`${args.source}:${args.localId}`,sourceResult:{privateResponse:args.source==='agenda'},containerInfo:{title:args.source}})};
 const service={replaceContents(){writes++;return {ok:true}}};
 const app=express();app.use(express.json());app.use('/list',createListRouter({listBrowse:browse,resourceAliases:aliases,logger:{info(){},warn(){},error(){}}}));app.use('/admin',createAdminContentRouter({householdContext:{resolve:()=> 'h'},listManagementService:service,resourceAliases:aliases,logger:{info(){},warn(){},error(){}}}));
 expect((await request(app).put('/admin/lists/menus/fhe').send({items:[]})).status).toBe(200);expect(writes).toBe(1);
 owned=true;
 const read=await request(app).get('/list/menu/fhe');expect(read.body.id || read.body.source).toBeTruthy();expect(read.headers['cache-control']).toBe('private, no-store');
 const blocked=await request(app).put('/admin/lists/menus/fhe').send({items:[]});expect(blocked.status).toBe(409);expect(blocked.body.code).toBe('resource_moved');expect(writes).toBe(1);
 expect((await request(app).put('/admin/lists/menus/other').send({items:[]})).status).toBe(200);
 owned='bad';expect((await request(app).put('/admin/lists/menus/fhe').send({items:[]})).status).toBe(503);expect(writes).toBe(2);owned=false;
 expect((await request(app).put('/admin/lists/menus/fhe').send({items:[]})).status).toBe(200);
});

it('reports disabled feature without registering a source or creating data', async () => {
 const dir=mkdtempSync(join(tmpdir(),'disabled-agenda-'));
 try {
  let registrations=0;const logger={info(){},warn(){},error(){}};
  const runtime=installParticipantRuntime({enabled:false,configService:{getDefaultHouseholdId:()=> 'h'},contentRegistry:{register(){registrations++;}},logger});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);app.use('/people',runtime.peopleRouter);app.use('/launches',runtime.participantRouter);
  expect((await request(app).get('/agendas')).status).toBe(503);expect((await request(app).get('/people')).status).toBe(503);
  expect((await request(app).post('/launches/describe').send({action:'open',target:{kind:'authored-action',value:'webcam'}})).status).toBe(503);
  expect(registrations).toBe(0);expect((await import('node:fs')).readdirSync(dir)).toEqual([]);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('serves the admin people directory when Agenda is disabled', async () => {
 const people=[{person:{kind:'member',id:'person-a'},display:{name:'Person A',avatar:null},active:true},{person:{kind:'guest',id:'guest-b'},display:{name:'Guest B',avatar:null},active:true}];
 const calls=[];const peopleDirectory={list:async args=>{calls.push(args);return people;},revision:async()=>7};
 const runtime=installParticipantRuntime({enabled:false,configService:{getDefaultHouseholdId:()=> 'h'},peopleDirectory,contentRegistry:{register(){throw Error('no source when disabled');}},logger:{info(){},warn(){},error(){}}});
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/people',runtime.peopleRouter);app.use('/agendas',runtime.agenda.adminRouter);
 const response=await request(app).get('/people');
 expect(response.status).toBe(200);expect(response.body).toEqual({people});expect(response.headers.etag).toBe('"7"');
 expect(calls).toEqual([{householdId:'h',query:'',includeArchived:false}]);
 expect((await request(app).get('/agendas')).status).toBe(503);
});

it('serves exact ownership lookup without requiring auth for unrelated lists', async () => {
 const {AgendaResourceAliases}=await import('../../../../__app_modules/household/agenda/server/composition.mjs');
 const {createListRouter}=await import('../../../../__capabilities/content-catalog/server/api/list.mjs');
 let mode=false;const aliases=new AgendaResourceAliases({registrations:[{kind:'menu',id:'fhe',owner:'agenda',canonicalContentId:'agenda:fhe',adminUrl:'/admin/content/agendas/fhe'}],authority:()=>{if(mode==='bad')throw Error('bad');return mode;}});
 const app=express();app.use('/list',createListRouter({resourceAliases:aliases,viewerForRequest:req=>req.get('x-test-auth')?{participant_id:'host',householdId:'h'}:null,logger:{info(){},warn(){},error(){}}}));
 expect((await request(app).get('/list/_ownership/menu/other')).body).toEqual({alias:null});
 expect((await request(app).get('/list/_ownership/menu/fhe')).body).toEqual({alias:null});mode=true;
 expect((await request(app).get('/list/_ownership/menu/fhe')).status).toBe(401);
 expect((await request(app).get('/list/_ownership/menu/fhe').set('x-test-auth','yes')).body).toEqual({alias:{owner:'agenda',canonicalContentId:'agenda:fhe'}});
 mode='bad';expect((await request(app).get('/list/_ownership/menu/fhe')).status).toBe(503);
});

it('projects codec-normalized ordinary list and media actions using real source capabilities', async () => {
 const {ContentSourceRegistry}=await import('../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs');
 const {RegistryContentCatalogGateway}=await import('../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs');
 const {ContentIdResolver}=await import('../../../../__capabilities/content-catalog/server/application/ContentIdResolver.mjs');
 const dir=mkdtempSync(join(tmpdir(),'agenda-ordinary-'));
 try {
  const registry=new ContentSourceRegistry();
  registry.register({source:'menu',prefixes:[],getItem:async()=>({id:'menu:songs',itemType:'container'}),getList:async()=>({items:[]}),getCapabilities:()=>['listable']});
  registry.register({source:'files',prefixes:[],getItem:async()=>({id:'files:song',mediaUrl:'/song'}),getList:async()=>({items:[]}),getCapabilities:()=>['playable']});
  const catalog=new RegistryContentCatalogGateway({registry});const resolver=new ContentIdResolver(catalog);
  const logger={info(){},warn(){},error(){}};
  const runtime=installParticipantRuntime({enabled:true,configService:programConfig(dir),peopleDirectory:{resolve:()=>null},contentRegistry:registry,contentServices:{contentIdResolver:resolver,contentCatalog:catalog},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger,clock:()=>new Date('2026-11-17T00:00:00Z')});
  const prepare=vi.spyOn(runtime.registry.get({id:'party-games',version:1}),'prepareSetup');
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);
  expect((await request(app).post('/agendas').send({title:'Together',meeting_day:'monday',series_id:'s'})).status).toBe(201);
  const added=await addItems(app,'op-rows',[{id:'nav',title:'Songs',target:'menu:songs',action:'List'},{id:'media',title:'Song',target:'files:song',action:'Play'}]);
  expect(added.status,JSON.stringify(added.body)).toBe(200);expect(added.body.results).toEqual([{itemId:'nav'},{itemId:'media'}]);
  const menu=await runtime.agenda.contentAdapter.getList('s',{viewer:{participant_id:'host',householdId:'h',role:'host'},participantLaunchVersion:1});
  const byUid=Object.fromEntries(menu.items.map(item=>[item.metadata?.uid,item]));
  expect(byUid.nav.actions.list).toMatchObject({contentId:'menu:songs'});expect(byUid.media.actions.play).toMatchObject({contentId:'files:song'});
  for (const item of [byUid.nav,byUid.media]) expect(item.disabled).not.toBe(true);
  // A navigation row stays plain; a media row launches (H4), passing its action through with nobody seated.
  expect(byUid.nav.participantLaunches).toBeUndefined();expect(byUid.media.participantLaunches.play.provider).toBe('agenda');
  expect(prepare).not.toHaveBeenCalled();
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('shows only existing UID artwork on the rows of an installed series list', async () => {
 const {mkdirSync,writeFileSync}=await import('node:fs');const dir=mkdtempSync(join(tmpdir(),'agenda-art-'));
 try {
  mkdirSync(join(dir,'img','lists'),{recursive:true});writeFileSync(join(dir,'img','lists','old.jpg'),'art');
  const {ContentSourceRegistry}=await import('../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs');
  const logger={info(){},warn(){},error(){}};
  const runtime=installParticipantRuntime({enabled:true,configService:programConfig(dir),peopleDirectory:{resolve:()=>null},contentRegistry:new ContentSourceRegistry(),contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger,clock:()=>new Date('2026-11-17T00:00:00Z')});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);
  expect((await request(app).post('/agendas').send({title:'Together',meeting_day:'monday',series_id:'s'})).status).toBe(201);
  const added=await addItems(app,'op-rows',['old','missing'].map(id=>({id,title:id,target:'webcam',action:'open'})));
  expect(added.status,JSON.stringify(added.body)).toBe(200);expect(added.body.results).toEqual([{itemId:'old'},{itemId:'missing'}]);
  const menu=await runtime.agenda.contentAdapter.getList('s',{viewer:{participant_id:'host',householdId:'h',role:'host'}});
  const [existing,missing]=menu.items;
  expect(existing.metadata.uid).toBe('old');expect(existing.thumbnail).toBe('/media/img/lists/old.jpg');
  expect(missing.metadata.uid).toBe('missing');expect(missing.thumbnail).toBeNull();
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('authorizes and canonicalizes direct Party Games targets with no launch-store writes',async()=>{
 const {readdirSync}=await import('node:fs');const dir=mkdtempSync(join(tmpdir(),'agenda-direct-'));
 try {
  const logger={info(){},warn(){},error(){}};const gamingApplication={getLaunchDescriptor:async id=>({definition_id:id,surface:{id:'party-games'},participantConsumer:{id:'party-games',version:1}})};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir},peopleDirectory:{resolve:()=>null},contentRegistry:{register(){}},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication,definitions:{},manifestStore:{}},logger});
  const viewer={role:'host',participant_id:'host',householdId:'h'};
  const target={kind:'app',appId:'party-games',definitionId:'charades:test',participantConsumer:{id:'spoof',version:77}};
  const options=await runtime.service.inspect({target,action:'open',viewer});expect(options.passthrough).toBe(true);expect(options.consumer).toEqual({id:'party-games',version:1});
  const result=await runtime.service.begin({target,action:'open',viewer,intent:'new',requestId:'r'});expect(result.kind).toBe('passthrough');expect(result.target.participantConsumer).toEqual({id:'party-games',version:1});
  expect(readdirSync(dir)).toEqual([]);
  await expect(runtime.service.inspect({target,action:'open',viewer:{...viewer,householdId:'foreign'}})).rejects.toMatchObject({code:'authorization_denied'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('negotiates participant references on exact legacy aliases through the installed source',async()=>{
 const {AgendaResourceAliases}=await import('../../../../__app_modules/household/agenda/server/composition.mjs');
 const {ContentSourceRegistry}=await import('../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs');
 const {RegistryContentCatalogGateway}=await import('../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs');
 const {ListBrowseService}=await import('../../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs');
 const {createListRouter}=await import('../../../../__capabilities/content-catalog/server/api/list.mjs');
 const dir=mkdtempSync(join(tmpdir(),'agenda-protocol-'));
 try {
  const aliases=new AgendaResourceAliases({registrations:[{kind:'menu',id:'fhe',owner:'agenda',canonicalContentId:'agenda:s',adminUrl:'/admin/content/agendas/s'}],authority:()=>true});
  const registry=new ContentSourceRegistry(),logger={info(){},warn(){},error(){}};
  const runtime=installParticipantRuntime({enabled:true,resourceAliases:aliases,configService:programConfig(dir),peopleDirectory:{resolve:()=>null},contentRegistry:registry,contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async id=>({definition_id:id,surface:{id:'party-games'},participantConsumer:{id:'party-games',version:1}})},definitions:{},manifestStore:{}},logger,clock:()=>new Date('2026-11-17T00:00:00Z')});
  const gateway=new RegistryContentCatalogGateway({registry});const browse=new ListBrowseService({contentCatalog:gateway,contentIdResolver:{resolve:id=>gateway.resolve(id)}});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);app.use('/list',createListRouter({listBrowse:browse,resourceAliases:aliases,viewerForRequest:()=>({participant_id:'host',role:'host',householdId:'h'}),logger}));
  expect((await request(app).post('/agendas').send({title:'Together',meeting_day:'monday',series_id:'s'})).status).toBe(201);
  const added=await addItems(app,'op-game',[{id:'game',title:'Game',target:'app:party-games/charades:test',action:'open',itemType:'party-games'}]);
  expect(added.status,JSON.stringify(added.body)).toBe(200);expect(added.body.results).toEqual([{itemId:'game'}]);
  const supported=await request(app).get('/list/menu/fhe').set('X-Dayside-Participant-Launch-Version','1');expect(supported.status).toBe(200);expect(supported.body.items[0].participantLaunches.open.schema).toBe('participant-launch-ref/v1');expect(supported.headers['cache-control']).toBe('private, no-store');
  // One launch path: an older device gets the same reference.
  const old=await request(app).get('/list/menu/fhe');expect(old.status).toBe(200);expect(old.body.items[0].disabled).toBeUndefined();expect(old.body.items[0].open).toBeDefined();expect(old.body.items[0].participantLaunches).toEqual(supported.body.items[0].participantLaunches);
 } finally {rmSync(dir,{recursive:true,force:true});}
});

it('guards normalized create names at the real list mutation boundary', async () => {
 const {AgendaResourceAliases}=await import('../../../../__app_modules/household/agenda/server/composition.mjs');
 const {createAdminContentRouter}=await import('../../../../__capabilities/content-catalog/server/api/admin/content.mjs');
 const {ListManagementService}=await import('../../../../__capabilities/content-catalog/server/application/services/ListManagementService.mjs');
 const calls=[];const service=new ListManagementService({listStore:{createList:(...args)=>{calls.push(args);return true;}},logger:{info(){}}});
 const aliases=new AgendaResourceAliases({registrations:[{kind:'menu',id:'fhe',owner:'agenda',canonicalContentId:'agenda:fhe',adminUrl:'/admin/content/agendas/fhe'}],authority:()=>true});
 const app=express();app.use(express.json());app.use('/admin',createAdminContentRouter({householdContext:{resolve:()=> 'h'},listManagementService:service,resourceAliases:aliases,logger:{info(){},warn(){},error(){}}}));
 for (const name of ['FHE',' FHE ','F.H.E.']) {
  const response=await request(app).post('/admin/lists/menus').send({name});
  expect(response.status).toBe(409);expect(response.body.code).toBe('resource_moved');
 }
 expect(calls).toEqual([]);
 expect((await request(app).post('/admin/lists/menus').send({name:'Other List'})).status).toBe(201);
 expect(calls).toEqual([['menus','other-list','h']]);
});

it('hands the people router Agenda\'s reference check for guest purges', async () => {
 const dir=mkdtempSync(join(tmpdir(),'installed-agenda-refs-'));
 try {
  let seen=null;
  const peopleDirectory={resolve:()=>null,list:()=>[],revision:()=>0,purgeGuest:async({householdId,id,references})=>{seen=await references({householdId,person:{kind:'guest',id}});return {revision:1,guests:[]};}};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir},peopleDirectory,contentRegistry:{register(){}},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication:{getLaunchDescriptor:async()=>null},definitions:{},manifestStore:{}},logger:{info(){},warn(){},error(){}}});
  expect(typeof runtime.agenda.personReferences).toBe('function');
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/people',runtime.peopleRouter);
  expect((await request(app).delete('/people/guests/visitor').set('If-Match','"0"')).status).toBe(200);
  expect(seen).toEqual([]);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
