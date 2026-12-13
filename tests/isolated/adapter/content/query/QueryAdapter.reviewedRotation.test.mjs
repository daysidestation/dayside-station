import { describe, it, expect } from 'vitest';
import { QueryAdapter } from '../../../../../__capabilities/content-catalog/server/adapters/providers/query/QueryAdapter.mjs';
import { SavedQueryService } from '../../../../../__capabilities/content-catalog/server/application/SavedQueryService.mjs';
const approved = {status:'approved', profiles:['sacred'], reviewer:'reviewer', reviewedAt:'2026-12-01', evidence:'watched performance'};
const queries = {
  valid: {type:'reviewed-rotation', params:{program:'winter', profile:'sacred', timeZone:'UTC'}},
  collection: {type:'reviewed-rotation', params:{program:'collection', profile:'sacred', timeZone:'UTC'}},
  cycle: {type:'reviewed-rotation', params:{program:'cycle', profile:'sacred', timeZone:'UTC'}},
  missing: {type:'reviewed-rotation', params:{program:'missing', profile:'sacred', timeZone:'UTC'}},
  overlay: {type:'reviewed-rotation', audio:{id:'plex:99'}, params:{program:'winter', profile:'sacred', timeZone:'UTC'}},
  clips: {type:'surround-segments', params:{works:'winter'}},
};
const rotationStore = {read: name => ({
  winter:{groups:[{source:'query:clips',items:{
    'plex:7#3': {...approved, segment:{start:10,end:20}},
    'plex:7#4': {...approved, status:'hold',segment:{start:20,end:30}},
    'plex:7#5': {...approved, segment:{start:30,end:41}},
    'plex:7#6': {...approved, profiles:['other'],segment:{start:40,end:50}},
  }}]},
  collection:{groups:[{source:'video',items:{'plex:8':approved}}]},
  cycle:{groups:[{source:'query:cycle',items:{'plex:7#3':approved}}]},
}[name] ?? null)};
const plex = {getItem: async id => ({id:`plex:${id}`,mediaType:'video',duration:100,metadata:{Media:[{Part:[{Stream:[{streamType:2}]}]}]},...(id === '8' ? {itemType:'container'} : {})}), resolvePlayables: async () => [{id:'plex:9',mediaType:'video'}]};
const adapter = new QueryAdapter({savedQueryService:new SavedQueryService({readQuery:n=>queries[n]}), rotationStore,
  registry:{resolve:id=>({adapter:plex,localId:id.slice(5)})}, now:()=>new Date('2026-12-01T12:00:00Z'),
  surroundSegments:{read:()=>[{contentId:'plex:7',title:'Concert',segments:[3,4,5,6].map((n,i)=>({n,name:`Clip ${n}`,start:10+i*10,end:20+i*10}))}]}});
describe('reviewed rotation',()=>{
  it('keeps only the reviewed cut with its performance identity',async()=>{
    const q=await adapter.resolvePlayables('query:valid');
    expect(q.map(x=>x.id)).toEqual(['plex:7#3']);
    expect(q[0]).toMatchObject({contentId:'plex:7',segment:{start:10,end:20}});
    expect(q.preserveOrder).toBe(true);
    expect(q.audio).toBeUndefined();
  });
  it('rejects an audio overlay',async()=>{ expect(await adapter.resolvePlayables('query:overlay')).toHaveLength(0); });
  it('rejects a container, recursion or a missing rotation',async()=>{
    for(const key of ['collection','cycle','missing']) expect(await adapter.resolvePlayables(`query:${key}`)).toHaveLength(0);
  });
});

it('excludes silent and unknown recordings for both whole videos and clips', async () => {
  const review = {...approved, segment:{start:10,end:20}};
  const ids = ['11','12','13','14'];
  const media = {
    '11': [{Part:[{Stream:[{streamType:1},{streamType:2}]}]}],
    '12': [{Part:[{Stream:[{streamType:1}]}]}],
    '13': undefined,
    '14': [{audioCodec:'aac',Part:[{}]}],
  };
  const item = id => ({id:`plex:${id}`,mediaType:'video', metadata:{Media:media[id]}});
  const plex = {getItem:async id=>item(id),resolvePlayables:async id=>[item(id)]};
  const instance = new QueryAdapter({
    savedQueryService:new SavedQueryService({readQuery:n=>n==='rotation'
      ? {type:'reviewed-rotation',params:{program:'test',profile:'sacred',timeZone:'UTC'}}
      : n==='clips' ? {type:'surround-segments',params:{works:'test'}} : null}),
    rotationStore:{read:()=>({groups:[
      {source:'video',items:Object.fromEntries(ids.map(id=>[`plex:${id}`,approved]))},
      {source:'query:clips',items:Object.fromEntries(ids.map(id=>[`plex:${id}#3`,review]))},
    ]})},
    surroundSegments:{read:()=>ids.map(id=>({contentId:`plex:${id}`,segments:[{n:3,name:'clip',start:10,end:20}]}))},
    registry:{resolve:id=>({adapter:plex,localId:id.slice(5)})},now:()=>new Date('2026-12-01T12:00:00Z'),
  });
  const result = await instance.resolvePlayables('query:rotation');
  expect(result.map(x=>x.id).sort()).toEqual(['plex:11','plex:11#3','plex:14','plex:14#3']);
});
