import {it,expect,vi} from 'vitest';
import express from 'express';
import request from 'supertest';
import {createAdminHouseholdRouter} from '../../../../__backend/src/4_api/v1/routers/admin/household.mjs';
import {KioskCooldownService} from '../../../../__backend/src/3_applications/shutdown/KioskCooldownService.mjs';
import {permissionGate} from '../../../../__backend/src/4_api/middleware/permissionGate.mjs';
function fixture({householdId='home',authenticated=true}={}){
 const read=vi.fn(async()=>({mode:'legacy',locked:true,enforcement:{incidentReportingError:'INCIDENT_REPORTING_UNAVAILABLE',consumers:[{deviceId:'portal',capability:'input-lock',acknowledged:false}],incidents:[]}}));
 const app=express();app.use((req,res,next)=>{req.householdId=householdId;req.roles=authenticated?['owner']:[];req.user=authenticated?{id:'parent'}:null;next();});
 app.use('/api/v1',permissionGate({roles:{owner:{apps:['admin']}},appRoutes:{admin:['admin/*']}}));
 app.use('/api/v1/admin/household',createAdminHouseholdRouter({householdAdminService:{},shutdownDiagnostics:{householdId:'home',read}}));return {app,read};
}
it('serves legacy evidence through the existing authenticated admin route',async()=>{
 const {app}=fixture();const response=await request(app).get('/api/v1/admin/household/shutdown/status');expect(response.status).toBe(200);expect(response.headers['cache-control']).toBe('no-store');expect(response.body.enforcement).toMatchObject({incidentReportingError:'INCIDENT_REPORTING_UNAVAILABLE',consumers:[{deviceId:'portal'}]});
});
it('requires admin authentication before reading Stop diagnostics',async()=>{
 const {app,read}=fixture({authenticated:false});expect((await request(app).get('/api/v1/admin/household/shutdown/status')).status).toBe(401);expect(read).not.toHaveBeenCalled();
});
it('rejects another household instead of returning the bound household diagnostics',async()=>{
 const {app,read}=fixture({householdId:'other'});expect((await request(app).get('/api/v1/admin/household/shutdown/status')).status).toBe(404);expect(read).not.toHaveBeenCalled();
 const home=fixture();expect((await request(home.app).get('/api/v1/admin/household/shutdown/status?householdId=other')).status).toBe(404);expect(home.read).not.toHaveBeenCalled();
});

function cooldownFixture({service,authenticated=true}={}){
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.householdId='home';req.user=authenticated?{sub:'parent-1'}:null;next();});
 app.use('/api/v1/admin/household',createAdminHouseholdRouter({householdAdminService:{},kioskCooldowns:service}));return app;
}
it('lists only the active breaks',async()=>{
 const list=vi.fn(async()=>[{deviceId:'portal',lockedAt:'a',lockedUntil:'2026-12-17T18:04:00.000Z',kind:'key-burst',hold:false,source:'x'}]);
 const res=await request(cooldownFixture({service:{list,release:vi.fn()}})).get('/api/v1/admin/household/shutdown/cooldowns');
 expect(res.status).toBe(200);expect(res.body).toEqual({cooldowns:[{deviceId:'portal',lockedUntil:'2026-12-17T18:04:00.000Z',kind:'key-burst',hold:false}]});
 expect(list).toHaveBeenCalledTimes(1);
});
it('release ends the break, recording the admin actor',async()=>{
 const release=vi.fn(async()=>true);
 const res=await request(cooldownFixture({service:{list:async()=>[],release}})).post('/api/v1/admin/household/shutdown/cooldowns/portal/release');
 expect(res.status).toBe(200);expect(res.body).toEqual({released:true});expect(release).toHaveBeenCalledWith({deviceId:'portal',actorId:'parent-1'});
});
it('release answers 404 when nothing is active',async()=>{
 const res=await request(cooldownFixture({service:{list:async()=>[],release:async()=>false}})).post('/api/v1/admin/household/shutdown/cooldowns/portal/release');
 expect(res.status).toBe(404);
});
it('answers 503 when cooldowns are unavailable',async()=>{
 const app=cooldownFixture({service:null});
 expect((await request(app).get('/api/v1/admin/household/shutdown/cooldowns')).status).toBe(503);
 const r=await request(app).post('/api/v1/admin/household/shutdown/cooldowns/portal/release');expect(r.status).toBe(503);expect(r.body).toEqual({error:'KIOSK_COOLDOWNS_UNAVAILABLE'});
});

it('works against the real KioskCooldownService: list, then release reconciles',async()=>{
 let doc={devices:{}};
 const onChanged=vi.fn();
 const service=new KioskCooldownService({repo:{read:async()=>doc,save:async d=>{doc=d;}},timezone:'America/Los_Angeles',clock:{now:()=>Date.parse('2026-12-17T18:00:00Z')},logger:{info(){},warn(){}},onChanged});
 await service.trip({deviceId:'portal',kind:'key-burst',score:9});onChanged.mockClear();
 const app=cooldownFixture({service});
 const list=await request(app).get('/api/v1/admin/household/shutdown/cooldowns');
 expect(list.status).toBe(200);expect(list.body.cooldowns).toEqual([{deviceId:'portal',lockedUntil:'2026-12-17T18:10:00.000Z',kind:'key-burst',hold:false}]);
 const rel=await request(app).post('/api/v1/admin/household/shutdown/cooldowns/portal/release');
 expect(rel.status).toBe(200);expect(rel.body).toEqual({released:true});expect(doc.devices.portal.released_by).toBe('parent-1');expect(onChanged).toHaveBeenCalledTimes(1);
 expect((await request(app).get('/api/v1/admin/household/shutdown/cooldowns')).body.cooldowns).toEqual([]);
 expect((await request(app).post('/api/v1/admin/household/shutdown/cooldowns/portal/release')).status).toBe(404);
});
