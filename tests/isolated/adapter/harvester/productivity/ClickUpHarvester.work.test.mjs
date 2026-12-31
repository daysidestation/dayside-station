import {describe,it,expect,vi} from 'vitest';
import {ClickUpHarvester} from '#adapters/harvester/productivity/ClickUpHarvester.mjs';
import {AS_OF,clickTask,stores,scope,quiet} from '../../../../_lib/work/observations.mjs';
function setup(http,previous){const s=stores();if(previous)s.current.set('sample:clickup',structuredClone(previous));const requests=[];return {...s,requests,harvester:new ClickUpHarvester({...s,httpClient:{get:async(url,options)=>{const u=new URL(url);for(const[k,v]of Object.entries(options?.params??{}))u.searchParams.set(k,String(v));requests.push(u);return {data:u.pathname==='/api/v2/list/sample-list'?{id:'sample-list',name:'Sample list',space:{id:'sample-space',name:'Sample space'},folder:{id:'sample-folder',name:'Sample'},statuses:[{status:'review',type:'custom'},{status:'accepted',type:'closed'}]}:await http(u)};}},getUserAuth:()=>({api_key:'fixture-key',workspace_id:'sample-team'}),adapterConfig:{statuses:['in progress'],done_statuses:['done']},workScopeForUser:()=>scope('delivery',['sample-list']),clock:()=>AS_OF,logger:quiet})};}
const spaces={spaces:[{id:'sample-space',name:'Sample space'}]};
const isDone=u=>u.searchParams.get('statuses[0]')==='done';
describe('ClickUp history writes', () => {
  const recent = AS_OF - 3600000;
  const completed = () => setup(async u => u.pathname.endsWith('/space') ? spaces : {
    tasks: isDone(u) ? [clickTask({ date_done: String(recent) })] : [],
    last_page: true,
  });

  it('skips a repeated completion while still refreshing current data and source health', async () => {
    const s = completed();
    const save = vi.spyOn(s.lifelogStore, 'save');
    const initial = await s.harvester.harvest('sample');
    expect(initial.status).toBe('success');
    expect(save).toHaveBeenCalledTimes(1);
    s.current.clear();
    expect(await s.harvester.harvest('sample')).toEqual(initial);
    expect(save).toHaveBeenCalledTimes(1);
    expect(s.current.get('sample:clickup').observedAt).toBe(AS_OF);
    expect(s.current.get('sample:clickup-health')).toMatchObject({ complete: true, observedAt: AS_OF });
  });

  it('writes legacy enrichment and retains separate completions in the same minute', async () => {
    const s = completed();
    const legacy = { id: 'sample-task', action: 'completed', time: '09:00' };
    s.history.set('sample:clickup', { '2026-11-17': [legacy] });
    await s.harvester.harvest('sample');
    const rows = s.history.get('sample:clickup')['2026-11-17'];
    expect(rows).toMatchObject([{ occurredAt: recent, accountId: 'delivery' }]);
    rows[0].occurredAt++;
    rows[0].occurrenceId = String(recent + 1);
    await s.harvester.harvest('sample');
    expect(s.history.get('sample:clickup')['2026-11-17'].map(row => row.occurredAt)).toEqual([recent + 1, recent]);
  });

  it('persists date and time ordering repairs even without incoming tasks', async () => {
    const s = setup(async u => u.pathname.endsWith('/space') ? spaces : { tasks: [], last_page: true });
    s.history.set('sample:clickup', { '2026-11-01': [{ time: '08:00' }], '2026-11-02': [{ time: '12:00' }] });
    await s.harvester.harvest('sample');
    const days = s.history.get('sample:clickup');
    expect(Object.keys(days)).toEqual(['2026-11-02', '2026-11-01']);
    days['2026-11-02'].push({ time: '10:00' });
    await s.harvester.harvest('sample');
    expect(s.history.get('sample:clickup')['2026-11-02']).toEqual([{ time: '10:00' }, { time: '12:00' }]);
  });
});

describe('complete ClickUp observations',()=>{
 it('does not stop at the old eleventh-page ceiling and keeps typed hierarchy ids/source dates',async()=>{
  const s=setup(async u=>u.pathname.endsWith('/space')?spaces:isDone(u)?{tasks:[],last_page:true}:{tasks:[clickTask({id:'task-'+u.searchParams.get('page')})],last_page:Number(u.searchParams.get('page'))===11});
  const r=await s.harvester.harvest('sample');const saved=s.current.get('sample:clickup');expect(saved.tasks).toHaveLength(12);expect(saved.tasks[0]).toMatchObject({id:'task-0',date_created:String(Date.parse('2021-04-20T11:26:56.521Z')),createdAt:Date.parse('2021-04-20T11:26:56.521Z'),modifiedAt:null,containerId:'sample-list',containerType:'list'});expect(saved.tasks[0].ancestorRefs.map(x=>[x.id,x.nativeKind])).toEqual([['sample-space','space'],['sample-folder','folder']]);expect(r.coverage.complete).toBe(true);expect(saved.observedAt).toBe(AS_OF);
 });
 it('marks estimated completion time explicitly and preserves actual completion separately',async()=>{
  const s=setup(async u=>u.pathname.endsWith('/space')?spaces:{tasks:isDone(u)?[clickTask({id:'actual',date_done:String(AS_OF-3600000)}),clickTask({id:'estimated',date_updated:String(AS_OF-7200000)})]:[],last_page:true});
  await s.harvester.harvest('sample');const events=s.history.get('sample:clickup')['2026-11-17'];expect(events.find(e=>e.id==='actual').occurredAtEstimated).toBe(false);expect(events.find(e=>e.id==='estimated').occurredAtEstimated).toBe(true);
 });
 it.each(['late_page','completed','limit'])('preserves complete current data on %s acquisition failure',async failure=>{
  const old={tasks:[{id:'old'}]},s=setup(async u=>{
   if(u.pathname.endsWith('/space'))return spaces;
   if(isDone(u)){if(failure==='completed')throw new Error('denied');return {tasks:[],last_page:true};}
   if(failure==='late_page'&&u.searchParams.get('page')==='1')throw Object.assign(new Error('limited'),{response:{status:429}});
   return {tasks:[clickTask()],last_page:failure==='completed'};
  },old);const r=await s.harvester.harvest('sample');expect(r.status).toBe('error');expect(r.coverage.complete).toBe(false);expect(s.current.get('sample:clickup')).toEqual(old);expect(s.history.size).toBe(0);expect(s.requests.length).toBeLessThanOrEqual(102);
 });
});

it('retains metadata for a configured empty list without inventing task activity',async()=>{const s=setup(async u=>u.pathname.endsWith('/space')?spaces:{tasks:[],last_page:true});await s.harvester.harvest('sample');expect(s.current.get('sample:clickup').containers).toContainEqual(expect.objectContaining({id:'sample-list',nativeKind:'list',statuses:[{status:'review',type:'custom'},{status:'accepted',type:'closed'}]}));});

it.each([
 ['a deleted list does not stop the others',{deleted:true},'success',true],
 ['a list of a space the account cannot see still fails the read',{deleted:false},'error',false],
])('%s',async(_name,gone,status,complete)=>{
 const s=stores(),lists={'sample-list':{id:'sample-list',name:'Sample list',space:{id:'sample-space'}},'gone-list':{id:'gone-list',name:'Gone',space:{id:'gone-space'},...gone}};
 const harvester=new ClickUpHarvester({...s,httpClient:{get:async url=>{const u=new URL(url),id=u.pathname.match(/\/list\/(.+)$/)?.[1];return {data:id?lists[id]:u.pathname.endsWith('/space')?spaces:{tasks:isDone(u)?[]:[clickTask()],last_page:true}};}},getUserAuth:()=>({api_key:'fixture-key',workspace_id:'sample-team'}),adapterConfig:{statuses:['in progress'],done_statuses:['done']},workScopeForUser:()=>scope('delivery',['gone-list','sample-list']),clock:()=>AS_OF,logger:quiet});
 expect(await harvester.harvest('sample')).toMatchObject({status,coverage:{complete}});
 expect(s.current.get('sample:clickup')?.containers.map(c=>c.id)).toEqual(complete?['sample-list']:undefined);
});
