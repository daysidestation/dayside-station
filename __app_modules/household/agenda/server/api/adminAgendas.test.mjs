import { describe, it, expect } from 'vitest';
import express from 'express';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
const series={schema:'agenda-series/v1',series_id:'s',household_id:'h',revision:0,title:'Together',calendar:{frequency:'weekly',timezone:'UTC',week_starts_on:'monday',default_day:'monday'},status:'active',defaults:{participants:[],list:{sections:[]},activity_settings:{}}};
const record={document:series,etag:'"one"'};
function app(role='parent', service={}) { const app=express(); app.use(express.json()); app.use((req,_res,next)=>{if(role) req.user={sub:'alice',roles:[role]}; next();}); app.use('/agendas',createAdminAgendasRouter({householdId:'h',planning:service,logger:{info(){},warn(){},error(){}}})); return app; }
describe('agenda HTTP authority and preconditions',()=>{
 it('requires authenticated host authority and an installed service',async()=>{expect((await request(app(null)).get('/agendas')).status).toBe(401); expect((await request(app('member')).get('/agendas')).status).toBe(403); expect((await request(app('parent',null)).get('/agendas')).status).toBe(503);});
 it('reads scoped series and returns the strong ETag',async()=>{const res=await request(app('parent',{readSeries:async input=>input.householdId==='h'?record:null})).get('/agendas/s'); expect(res.status).toBe(200); expect(res.headers.etag).toBe('"one"');});
 it('requires If-Match to archive and reports conflicts',async()=>{const service={archiveSeries:async()=>{throw Object.assign(new Error('changed'),{code:'revision_conflict'});}}; expect((await request(app('parent',service)).post('/agendas/s/archive').send({})).status).toBe(428); expect((await request(app('parent',service)).post('/agendas/s/archive').set('If-Match','"stale"').send({})).status).toBe(409);});
 it('rejects untrusted body fields before creating',async()=>{let called=false;const res=await request(app('parent',{createSeries:async()=>{called=true;}})).post('/agendas').send({title:'T',meeting_day:'monday',household_id:'foreign'}); expect(res).toMatchObject({status:422,body:{errors:[{field:'household_id'}]}}); expect(called).toBe(false);});
 it('the weekly-plan write routes are gone',async()=>{for (const [method,url] of [['post','/agendas/s/plans'],['put','/agendas/s/plans/p'],['post','/agendas/s/plans/p/publish'],['put','/agendas/s'],['get','/agendas/s/planning-context']]) expect((await request(app('parent',{readSeries:async()=>record}))[method](url).send({})).status).toBe(404);});
});

describe('program route errors log their cause', () => {
  const programApp = (program, calls) => {
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'parent-1', roles: ['parent'] }; next(); });
    const logger = { info() {}, warn: (...args) => calls.push(args), error: (...args) => calls.push(args) };
    app.use('/api/v1/admin/content/agendas', createAdminAgendasRouter({ householdId: 'h', planning: {}, program, logger }));
    return app;
  };
  it('a refused program command logs its code, message, field and path', async () => {
    const calls = [];
    const program = { table: async () => { throw Object.assign(new Error('That date is taken'), { code: 'date_conflict', field: 'date' }); } };
    const res = await request(programApp(program, calls)).get('/api/v1/admin/content/agendas/series-a/table?from=2030-01-06');
    expect(res.status).toBe(409);
    expect(calls).toEqual([['agenda.http.refused', { code: 'date_conflict', status: 409, message: 'That date is taken', field: 'date', path: '/api/v1/admin/content/agendas/series-a/table' }]]);
  });
  it('a malformed file logs its cause (Review Focus 5)', async () => {
    const calls = [];
    const program = { table: async () => { throw Object.assign(new Error('Unreadable document'), { code: 'invalid_document', field: 'program' }); } };
    const res = await request(programApp(program, calls)).get('/api/v1/admin/content/agendas/series-a/table');
    expect(res.status).toBe(422);
    expect(calls).toEqual([['participant.http.error', { code: 'invalid_document', status: 422, message: 'Unreadable document', field: 'program', path: '/api/v1/admin/content/agendas/series-a/table' }]]);
  });
});
