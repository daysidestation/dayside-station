import { it, expect, describe, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createPeopleRouter } from './people.mjs';
function app(directory,role='parent'){const app=express();app.use(express.json());app.use((req,_res,next)=>{if(role) req.user={sub:'alice',roles:[role]};next();});app.use('/people',createPeopleRouter({householdId:'home',directory,logger:{info(){},warn(){},error(){}}}));return app;}
it('enforces host and guest preconditions',async()=>{expect((await request(app(null,null)).get('/people')).status).toBe(401);expect((await request(app({},'member')).post('/people/guests').send({id:'g',name:'Guest'})).status).toBe(403);expect((await request(app({})).post('/people/guests').send({id:'g',name:'Guest'})).status).toBe(428);});
it('returns the created identity and new revision',async()=>{const directory={createGuest:async({householdId,input})=>({revision:1,guests:[{...input,active:true}]}),resolve:()=>({person:{kind:'guest',id:'g'},display:{name:'Guest',avatar:null},active:true})}; const res=await request(app(directory)).post('/people/guests').set('If-Match','"0"').send({id:'g',name:'Guest'});expect(res).toMatchObject({status:201,body:{person:{kind:'guest',id:'g'}}});expect(res.headers.etag).toBe('"1"');});
it('uses the real revisioned directory and leaves stale edits unapplied',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs');const {tmpdir}=await import('node:os');const path=await import('node:path');const {PeopleDirectory}=await import('../application/PeopleDirectory.mjs');const {YamlNamedGuestStore}=await import('../adapters/YamlNamedGuestStore.mjs');const dir=mkdtempSync(path.join(tmpdir(),'people-http-'));
 try{const directory=new PeopleDirectory({householdDirectory:{userIds:()=>[],userProfile:()=>null},guestStore:new YamlNamedGuestStore({pathForHousehold:()=>path.join(dir,'guests.yml')})});const client=app(directory);const initial=await request(client).get('/people');expect(initial.headers.etag).toBe('"0"');const create=await request(client).post('/people/guests').set('If-Match',initial.headers.etag).send({id:'visitor',name:'Visitor'});expect(create).toMatchObject({status:201,body:{person:{kind:'guest',id:'visitor'}}});const stale=await request(client).put('/people/guests/visitor').set('If-Match','"0"').send({name:'Other'});expect(stale).toMatchObject({status:409,body:{code:'revision_conflict'}});expect((await request(client).get('/people')).body.people[0].display.name).toBe('Visitor');}finally{rmSync(dir,{recursive:true,force:true});}
});
it('rejects nonsemantic avatar data without creating a guest',async()=>{const {PeopleDirectory}=await import('../application/PeopleDirectory.mjs');let writes=0;const directory=new PeopleDirectory({householdDirectory:{userIds:()=>[]},guestStore:{read:()=>({revision:0,guests:[]}),write:()=>{writes++;}}});const res=await request(app(directory)).post('/people/guests').set('If-Match','"0"').send({id:'g',name:'Guest',avatar:{url:'https://example.test'}});expect(res).toMatchObject({status:422,body:{errors:[{field:'avatar'}]}});expect(writes).toBe(0);});
it('reports unavailable service without leaving the route unmounted',async()=>{expect(await request(app(null)).get('/people')).toMatchObject({status:503,body:{code:'feature_unavailable'}});});
describe('POST /people/guests without an id', () => {
  let dir; let client;
  beforeEach(async () => {
    const { mkdtempSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const path = await import('node:path');
    const { PeopleDirectory } = await import('../application/PeopleDirectory.mjs'); const { YamlNamedGuestStore } = await import('../adapters/YamlNamedGuestStore.mjs');
    dir = mkdtempSync(path.join(tmpdir(), 'people-http-'));
    client = app(new PeopleDirectory({ householdDirectory: { userIds: () => [] }, guestStore: new YamlNamedGuestStore({ pathForHousehold: () => path.join(dir, 'guests.yml') }) }));
  });
  afterEach(async () => { const { rmSync } = await import('node:fs'); rmSync(dir, { recursive: true, force: true }); });

  it('mints the id from the name and answers 201 with the entry and new revision', async () => {
    const res = await request(client).post('/people/guests').set('If-Match', '"0"').send({ name: 'Guest 1' });
    expect(res).toMatchObject({ status: 201, body: { person: { kind: 'guest', id: 'guest-1' }, display: { name: 'Guest 1', avatar: null }, active: true } });
    expect(res.headers.etag).toBe('"1"');
  });

  it('a replay with a stale If-Match returns the same guest (200) without writing', async () => {
    await request(client).post('/people/guests').set('If-Match', '"0"').send({ name: 'Guest 1' });
    const replay = await request(client).post('/people/guests').set('If-Match', '"0"').send({ name: 'guest 1' });
    expect(replay).toMatchObject({ status: 200, body: { person: { kind: 'guest', id: 'guest-1' }, display: { name: 'Guest 1' }, active: true } });
    expect(replay.headers.etag).toBe('"1"');
    expect((await request(client).get('/people')).body.people).toHaveLength(1);
  });

  it('a different name at a stale If-Match is still a 409', async () => {
    await request(client).post('/people/guests').set('If-Match', '"0"').send({ name: 'Guest 1' });
    expect(await request(client).post('/people/guests').set('If-Match', '"0"').send({ name: 'Guest 2' })).toMatchObject({ status: 409, body: { code: 'revision_conflict' } });
  });

  it('still requires If-Match', async () => {
    expect((await request(client).post('/people/guests').send({ name: 'Guest 1' })).status).toBe(428);
  });
});
