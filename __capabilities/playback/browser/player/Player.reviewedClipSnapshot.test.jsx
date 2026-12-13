import React, {createRef} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, render, waitFor} from '@testing-library/react';
import {QueryAdapter} from '../../../content-catalog/server/adapters/providers/query/QueryAdapter.mjs';
import {SavedQueryService} from '../../../content-catalog/server/application/SavedQueryService.mjs';
import {toQueueItem} from '../../server/api/queue.mjs';
import {createPlayerSessionBridge} from '../sessions/playerSessionBridge.js';
import {createPlayerSessionRegistry} from '../sessions/playerSessionRegistry.js';
import {createRegistrySessionSource} from '../sessions/registrySessionSource.js';
import Player from './Player.jsx';
import {DaylightAPI} from '../../../../frontend/src/lib/api.mjs';
vi.mock('../../../../frontend/src/lib/api.mjs',()=>({DaylightAPI:vi.fn()}));
afterEach(()=>{cleanup();vi.restoreAllMocks();});

it('carries exact reviewed clip IDs and windows from query into Player and the session snapshot',async()=>{
  const review={status:'approved',profiles:['sacred'],reviewer:'reviewer',reviewedAt:'2026-12-01',evidence:'watched'};
  const savedQueryService=new SavedQueryService({readQuery:name=>name==='rotation'
    ? {type:'reviewed-rotation',params:{program:'winter',profile:'sacred',timeZone:'UTC'}}
    : name==='clips' ? {type:'surround-segments',params:{works:'winter'}} : null});
  const plex={getItem:async id=>({id:`plex:${id}`,source:'plex',localId:id,title:'Concert',mediaType:'video',mediaUrl:'/stream',duration:100,metadata:{Media:[{Part:[{Stream:[{streamType:2}]}]}]}})};
  const query=new QueryAdapter({savedQueryService,rotationStore:{read:()=>({groups:[{source:'query:clips',items:{
    'plex:7#3':{...review,segment:{start:10,end:20}},'plex:7#4':{...review,segment:{start:30,end:40}},
  }}]})},registry:{resolve:id=>({adapter:plex,localId:id.slice(5)})},
    surroundSegments:{read:()=>[{contentId:'plex:7',segments:[{n:3,name:'First',start:10,end:20},{n:4,name:'Second',start:30,end:40}]}]},now:()=>new Date('2026-12-01T12:00:00Z')});
  const raw=await query.resolvePlayables('query:rotation');
  const projected=raw.map(toQueueItem);
  expect(projected.map(item=>item.contentId).sort()).toEqual(['plex:7#3','plex:7#4']);
  DaylightAPI.mockImplementation(async path=>String(path).includes('/queue/') ? {items:projected} : {});
  vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});
  vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});
  const ref=createRef();render(<Player ref={ref} queue={{contentId:'query:rotation'}} clear={()=>{}} />);
  await waitFor(()=>expect(ref.current?.getQueueSnapshot()?.items).toHaveLength(2));
  const registry=createPlayerSessionRegistry();
  const bridge=createPlayerSessionBridge({getPlayerHandle:()=>ref.current,registry,setIntervalFn:()=>1,clearIntervalFn:()=>{}});
  bridge.start();
  const source=createRegistrySessionSource({registry,ownerId:'tv',sessionId:'test'});
  const snapshot=source.getSnapshot();
  const current=ref.current.getNowPlaying().item;
  expect(current.contentId).toBe(projected[0].id);
  expect(current.segment).toEqual(projected[0].segment);
  expect(snapshot.currentItem.contentId).toBe(projected[0].id);
  const entry=snapshot.queue.items[snapshot.queue.currentIndex];
  expect(entry.contentId).toBe(projected[0].id);
  expect(entry.queueItemId).toBeTruthy();
  expect(entry.segment).toEqual(projected[0].segment);
  act(()=>ref.current.advance());
  await waitFor(()=>expect(ref.current.getNowPlaying().item.contentId).toBe(projected[1].id));
  const second=source.getSnapshot();
  expect(second.currentItem.contentId).toBe(projected[1].id);
  expect(second.queue.items[second.queue.currentIndex].queueItemId).not.toBe(entry.queueItemId);
  bridge.stop();
});
