import {it,expect} from 'vitest';
import express from 'express';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import {YamlSeriesRepository} from '../adapters/yaml/YamlSeriesRepository.mjs';
import {AgendaPlanningService} from '../application/AgendaPlanningService.mjs';
import {createAdminAgendasRouter} from './adminAgendas.mjs';

it('creates a series over HTTP, lists it and archives it',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'agenda-http-'));
 try {
  const pathForHousehold=id=>path.join(dir,id);
  const series=new YamlSeriesRepository({pathForHousehold});
  const planning=new AgendaPlanningService({series,clock:()=>new Date('2026-11-16T20:00:00Z'),householdTimezone:'UTC',logger:{info(){}}});
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});
  app.use('/agendas',createAdminAgendasRouter({householdId:'home',planning,logger:{info(){},warn(){},error(){}}}));
  const created=await request(app).post('/agendas').send({title:'Together',meeting_day:'sunday'});
  expect(created).toMatchObject({status:201,body:{schema:'agenda-series/v2',series_id:'together',household_id:'home',calendar:{meeting_day:'sunday',timezone:'UTC'}}});
  expect(created.headers.etag).toMatch(/^"/);
  expect((await request(app).post('/agendas').send({title:'Other',meeting_day:'sunday',series_id:'together'}))).toMatchObject({status:409,body:{code:'identity_conflict'}});
  expect((await request(app).post('/agendas').send({title:'',meeting_day:'someday'}))).toMatchObject({status:422,body:{code:'invalid_request'}});
  expect((await request(app).get('/agendas')).body.series.map(({document})=>document.series_id)).toEqual(['together']);
  // The weekly-plan routes are gone.
  expect((await request(app).get('/agendas/together/plans')).status).toBe(404);
  expect((await request(app).put('/agendas/together/image').send({image:'/media/img/lists/art.jpg'})).status).toBe(428);
  const pictured=await request(app).put('/agendas/together/image').set('If-Match',created.headers.etag).send({image:'/media/img/lists/art.jpg'});
  expect(pictured).toMatchObject({status:200,body:{image:'/media/img/lists/art.jpg'}});
  expect((await request(app).put('/agendas/together/image').set('If-Match',created.headers.etag).send({image:null}))).toMatchObject({status:409,body:{code:'revision_conflict'}});
  expect((await request(app).put('/agendas/together/image').set('If-Match',pictured.headers.etag).send({image:'javascript:x'}))).toMatchObject({status:422});
  const archived=await request(app).post('/agendas/together/archive').set('If-Match',pictured.headers.etag).send({});
  expect(archived).toMatchObject({status:200,body:{status:'archived'}});
 } finally {rmSync(dir,{recursive:true,force:true});}
});
