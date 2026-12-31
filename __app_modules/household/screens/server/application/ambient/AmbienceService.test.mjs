import { describe, it, expect, vi } from 'vitest';
import { AmbienceService, matchesVideoVisit } from './AmbienceService.mjs';
import { ScreenContentTracker } from '#apps/devices/services/ScreenContentTracker.mjs';
const keys = ['christmas-sacred','christmas-secular','christmas-mixed','july-4th','sunday','general'];
function room({ presets = {}, power = 'off', unavailable = [], occupied = false, wakeOk = true, vacation = true, snapshot = null, takeover = false, stepBack = false, newOwner = false, initialArt = false, takeoverSecond = false, duringFinalCall = false, replacement = null, replacementFirst = false, failTier = null, date = '2026-11-29T20:00:00Z' } = {}) {
  let now = Date.parse(date);
  let scene = { scene: initialArt ? {kind:'art',...(initialArt === 'screensaver' ? {} : {ref:'art:manual'}),ready:true} : { kind: ['active','active-valid'].includes(stepBack) ? 'active' : occupied || stepBack ? 'media' : 'home', ...(stepBack === 'active-valid' ? {ref:'art:quiet',visitId:'visit-one'} : {}), ready: true }, lastSeen: now };
  let reads = 0, generation = 0, callReads = 0;
  let activeSnapshot = snapshot || (stepBack ? {state:'playing',currentItem:{contentId:'plex:a'},queue:{currentIndex:0,items:[{contentId:'plex:a',queueItemId:'visit-a'}]},meta:{playbackOwner:{ownerInstanceId:'player-a'}}} : null);
  const input = vi.fn(async () => { now += 1; scene = {scene:{kind:newOwner ? 'other' : 'home',ready:true},lastSeen:now}; return {ok:true}; });
  const selector = { themes:{}, device:'tv', timeZone:'America/Los_Angeles', schedule:{vacation_entity:'binary_sensor.vacation'},
    programs:Object.fromEntries(keys.map(key => [key,{art:`art:${key}`,active:`art:${key}-music`,showtime:`query:${key}`}])) };
  const tracker = { current: () => scene, ownerGeneration: () => generation };
  const wake = vi.fn(async (_id, query, opts) => {
    if (opts.guardAmbience && query.queue && initialArt) {
      if (!opts.guardAmbience()) return {ok:false};
      now++;
      activeSnapshot = {state:'playing',currentItem:{contentId:'plex:1'},queue:{currentIndex:0,items:[{contentId:'plex:1',queueItemId:'video'}]}};
      return {ok:true,dispatchId:opts.dispatchId};
    }
    if (!wakeOk) return { ok:false };
    now += 1; scene = { scene:{kind:query.display?.endsWith('-music') ? 'active' : 'art',ready:true,ref:query.display},lastSeen:now };
    return {ok:true,dispatchId:opts.dispatchId};
  });
  const service = new AmbienceService({ catalog:{load:async()=>selector},
    artService:{isFixedCollection:async key => key === 'fixed',getPreset:async key => ({kind:'found',value:presets[key] ?? (key.endsWith('-music')
      ? {matching:{profile:key.slice(0,-6)},music:{queue:'plex:music'}}
      : {reviewProfile:key,advance:'timer'})})},
    ambianceService:{canPresent:async ({trackIds}) => { if (takeover) scene = { scene: {kind:'media',ready:true},lastSeen:now }; return !unavailable.includes(trackIds ? 'active':'art'); }},
    savedQueryService:{getQuery:async () => ({items:[{source:'reviewed-rotation',params:{profile:'christmas-sacred'}}]})}, contentCatalog:{resolve:async ref => { if ((failTier === 'showtime' && ref.startsWith('query:')) || (failTier === 'active' && ref === 'plex:music')) throw new Error('unavailable'); return ref; },resolvePlayables:async (_at, _ref, how) => how?.opened ? [{id:'plex:1'}] : []},
    fleet:{state:async () => { if (++reads === (replacementFirst ? 1 : 2) && replacement === 'active-visit') { scene={scene:{kind:'active',ref:'art:quiet',visitId:'visit-two',ready:true},lastSeen:now}; } else if (reads === (replacementFirst ? 1 : 2) && replacement) { activeSnapshot = {...activeSnapshot,currentItem:{contentId:replacement === 'new-visit' ? 'plex:a' : 'plex:b'},queue:{currentIndex:0,items:[{contentId:replacement === 'new-visit' ? 'plex:a' : 'plex:b',queueItemId:'visit-b'}]}}; } if (reads === 2 && takeoverSecond) { generation++; scene = {scene:{kind:'media',ref:'plex:new',ready:true},lastSeen:now}; } return {state:{power:{displays:{tv:power}}}}; }}, sessions:{getSnapshot:()=>activeSnapshot ? {online:true,lastSeenAt:new Date(now).toISOString(),snapshot:activeSnapshot} : null, input},tracker,
    sendDisplay:async (_id, ref) => { now += 1; scene = {scene:{kind:'art',ref,ready:true},lastSeen:now}; return {ok:true}; }, wakeAndLoad:{execute:wake}, hasActiveCall:()=>{ if (++callReads === 3 && duringFinalCall) { generation++; scene={scene:{kind:'home',ready:true},lastSeen:now}; } return false; }, vacationOff:async()=>vacation,
    clock:{now:()=>now,wait:async ms=>{now+=ms;}}, newId:()=> 'dispatch', logger:{info(){},warn(){}} });
  return {service,wake,input,selector};
}
describe('AmbienceService', () => {
  it('uses the same sacred fallback for schedules and remotes', async () => {
    for (const source of ['schedule','remote']) {
      const {service} = room({unavailable:['active']});
      expect(await service.start({deviceId:'tv',source,tier:'active'})).toMatchObject({status:'started',occasion:'christmas-sacred',tier:'art'});
    }
  });
  it.each([{power:'on'}, {power:'unknown'}, {occupied:true}, {vacation:false}])('skips unsafe admission %j', async options => {
    const {service,wake} = room(options);
    expect((await service.start({deviceId:'tv',source:'schedule',tier:'active'})).status).toBe('skipped');
    expect(wake).not.toHaveBeenCalled();
  });
  it('does not report a failed wake as started', async () => {
    const {service,wake} = room({wakeOk:false});
    expect((await service.start({deviceId:'tv',source:'schedule',tier:'active'})).status).toBe('failed');
    expect(wake).toHaveBeenCalledTimes(1);
  });
  it('protects a paused media snapshot', async () => {
    const {service,wake} = room({snapshot:{state:'paused',currentItem:{contentId:'plex:movie'}}});
    expect((await service.start({deviceId:'tv',source:'schedule',tier:'art'})).status).toBe('skipped');
    expect(wake).not.toHaveBeenCalled();
  });
  it('rejects an owner that arrives during preflight', async () => {
    const {service,wake} = room({takeover:true});
    expect((await service.start({deviceId:'tv',source:'schedule',tier:'art'})).status).toBe('skipped');
    expect(wake).not.toHaveBeenCalled();
  });
  it('skips a schedule outside Christmas while remote art remains available', async () => {
    const {service,wake} = room({date:'2026-11-26T20:00:00Z'});
    expect((await service.start({deviceId:'tv',source:'schedule',tier:'art'})).status).toBe('skipped');
    expect(wake).not.toHaveBeenCalled();
    expect((await service.start({deviceId:'tv',source:'remote',tier:'art'})).status).toBe('started');
  });

  it('replaces a qualifying owner with art only after home', async () => {
    const {service,wake} = room({stepBack:true,power:'on'});
    expect(await service.start({deviceId:'tv',source:'step-back',tier:'art'})).toMatchObject({status:'started',tier:'art'});
    expect(wake).not.toHaveBeenCalled();
  });
  it('cancels step-back if another owner appears during home', async () => {
    const {service} = room({stepBack:true,power:'on',newOwner:true});
    expect(await service.start({deviceId:'tv',source:'step-back',tier:'art'})).toMatchObject({status:'skipped',reason:'new-owner'});
  });

  it('does not send Home when a new owner arrives during the final fleet read', async () => {
    const {service,input} = room({stepBack:true,power:'on',takeoverSecond:true});
    expect(await service.start({deviceId:'tv',source:'step-back',tier:'art'})).toMatchObject({status:'skipped',reason:'new-owner'});
    expect(input).not.toHaveBeenCalled();
  });
  it('refuses step-back when an Active scene lacks a visit identity', async () => {
    const {service,input} = room({stepBack:'active',power:'on'});
    expect((await service.start({deviceId:'tv',source:'step-back',tier:'art'})).status).toBe('skipped');
    expect(input).not.toHaveBeenCalled();
  });
  it('permits step-back for an identified Active visit', async () => {
    const {service,input} = room({stepBack:'active-valid',power:'on'});
    expect((await service.start({deviceId:'tv',source:'step-back',tier:'art'})).status).toBe('started');
    expect(input).toHaveBeenCalledOnce();
  });
  it('does not send Home to a replacement Active scene with the same ref', async () => {
    const {service,input} = room({stepBack:'active-valid',power:'on',replacement:'active-visit'});
    expect((await service.start({deviceId:'tv',source:'step-back',tier:'art'})).status).toBe('skipped');
    expect(input).not.toHaveBeenCalled();
  });
  it('does not send Home if the media owner changes during initial admission', async () => {
    const {service,input} = room({stepBack:true,power:'on',replacement:'new-media',replacementFirst:true});
    expect((await service.start({deviceId:'tv',source:'step-back',tier:'art'})).status).toBe('skipped');
    expect(input).not.toHaveBeenCalled();
  });
  it.each(['new-media','new-visit'])('does not send Home after same-kind %s replacement', async replacement => {
    const {service,input} = room({stepBack:true,power:'on',replacement});
    expect((await service.start({deviceId:'tv',source:'step-back',tier:'art'})).status).toBe('skipped');
    expect(input).not.toHaveBeenCalled();
  });
  it('cancels if an owner appears and leaves while the final call check awaits', async () => {
    const {service} = room({stepBack:true,power:'on',duringFinalCall:true});
    expect(await service.start({deviceId:'tv',source:'step-back',tier:'art'})).toMatchObject({status:'skipped',reason:'new-owner'});
  });
  it.each([['showtime','showtime','active'],['active','active','art']])('falls back within the same row if %s preflight throws', async (_name, requested, expected) => {
    const {service} = room({failTier:requested});
    const preview = await service.preview(requested,new Date('2026-11-29T20:00:00Z'));
    expect(preview).toMatchObject({occasion:'christmas-sacred',tier:expected,ref:expected === 'art' ? 'art:christmas-sacred' : 'art:christmas-sacred-music'});
  });
  it('protects named art while allowing the boot screensaver', async () => {
    const protectedRoom=room({initialArt:true});
    expect((await protectedRoom.service.start({deviceId:'tv',source:'remote'})).status).toBe('skipped');
    expect(protectedRoom.wake).not.toHaveBeenCalled();
    const screensaverRoom=room({initialArt:'screensaver'});
    expect((await screensaverRoom.service.start({deviceId:'tv',source:'remote'})).status).toBe('started');
  });

});

import { createAmbienceRuntime } from '../../ambient-runtime.mjs';

describe('ambience runtime composition', () => {
  it('constructs a dormant runtime when no selector is installed', async () => {
    const runtime = createAmbienceRuntime({catalog:{load:async()=>null}});
    expect(await runtime.configureRemote()).toBeNull();
    expect(await runtime.configured('tv')).toBe(false);
    expect(runtime.status()).toEqual({tier:'art',expiresAt:null});
  });
  it('supplies fresh media state to the mapped remote', async () => {
    const now = Date.parse('2026-11-29T20:00:00Z');
    const transport = vi.fn();
    const selector = {device:'tv',controller:{mqtt_topic:'test/action',arm_ms:600000,settle_ms:500,actions:{toggle:'toggle'}}};
    const runtime = createAmbienceRuntime({catalog:{load:async()=>selector}, clock:{now:()=>now},newId:()=> 'id',
      fleet:{state:async()=>({state:{power:{displays:{tv:'on'}}}})},
      tracker:{current:()=>({scene:{kind:'media',ready:true}})},
      sessions:{getSnapshot:()=>({online:true,lastSeenAt:new Date(now).toISOString(),snapshot:{state:'playing'}}),transport}});
    const remote = await runtime.configureRemote();
    await remote.handleAction('test/action','toggle');
    expect(transport).toHaveBeenCalledWith('tv',expect.objectContaining({action:'pause'}));
  });
});

describe('video confirmation', () => {
  const clip = {id:'plex:7#3',contentId:'plex:7',segment:{start:10,end:20}};
  const snapshot = () => ({state:'playing',position:15,currentItem:{contentId:'plex:7'},
    queue:{currentIndex:0,executionOrder:['visit'],items:[{queueItemId:'visit',contentId:'plex:7',segment:{start:10,end:20}}]}});
  it('accepts the matching segment in the active queue visit', () => {
    expect(matchesVideoVisit(snapshot(),[clip])).toBe(true);
  });
  it('accepts the clip identity preserved by the Player bridge', () => {
    const state = snapshot(); state.currentItem.contentId = 'plex:7#3'; state.queue.items[0].contentId = 'plex:7#3';
    expect(matchesVideoVisit(state,[clip])).toBe(true);
  });
  it('rejects the recording alone, a different cut, or an inactive queue visit', () => {
    const missing = snapshot(); delete missing.queue.items[0].segment;
    const retimed = snapshot(); retimed.queue.items[0].segment.end=21;
    const wrongVisit = snapshot(); wrongVisit.queue.executionOrder=['another'];
    const wrongPosition = snapshot(); wrongPosition.position=21;
    const wrongClip = snapshot(); wrongClip.queue.items[0].id='plex:7#4';
    for (const state of [missing,retimed,wrongVisit,wrongPosition,wrongClip]) expect(matchesVideoVisit(state,[clip])).toBe(false);
  });
});

it('cancels if an ordinary owner appears and disappears during preparation', async () => {
  let now = Date.parse('2026-11-29T20:00:00Z');
  const tracker = new ScreenContentTracker({presenceGateway:{subscribeScreenPresence(){}},clock:{now:()=>now},logger:{info(){}}});
  tracker.record({deviceId:'tv',scene:{kind:'home',ready:true}});
  const selector = {device:'tv',timeZone:'America/Los_Angeles',programs:Object.fromEntries(keys.map(key=>[key,{art:`art:${key}`}]))};
  const deliver = vi.fn();
  const wakeAndLoad = {execute:vi.fn(async (_id,_query,{guardAmbience,dispatchId}) => {
    tracker.record({deviceId:'tv',scene:{kind:'art',ready:true}}); // ordinary wake screensaver
    expect(guardAmbience()).toBe(true);
    tracker.record({deviceId:'tv',scene:{kind:'media',ref:'plex:movie',ready:true}});
    tracker.record({deviceId:'tv',scene:{kind:'home',ready:true}});
    if (guardAmbience()) deliver();
    return {ok:false,dispatchId};
  })};
  const service = new AmbienceService({catalog:{load:async()=>selector},tracker,wakeAndLoad,
    artService:{getPreset:async key=>({kind:'found',value:{reviewProfile:key,advance:'timer'}})},    ambianceService:{canPresent:async()=>true},fleet:{state:async()=>({state:{power:{displays:{tv:'off'}}}})},
    sessions:{getSnapshot:()=>null},hasActiveCall:()=>false,clock:{now:()=>now,wait:async ms=>{now+=ms;}},newId:()=> 'id',logger:{info(){},warn(){}}});
  expect((await service.start({deviceId:'tv',source:'remote'})).status).toBe('failed');
  expect(wakeAndLoad.execute).toHaveBeenCalledOnce();
  expect(deliver).not.toHaveBeenCalled();
});

it('refuses a clock without wait: the service holds no timers of its own', () => {
  expect(() => new AmbienceService({ clock: { now: () => 0 } })).toThrow(/clock port with wait/);
  expect(() => new AmbienceService({})).toThrow(/clock port with wait/);
});

it('the runtime gives a plain clock a wait and keeps its now', async () => {
  const runtime = createAmbienceRuntime({ catalog: { load: async () => null }, clock: { now: () => 42 } });
  expect(runtime.service).toBeInstanceOf(AmbienceService);
});

it.each([['silent','art'],['ambient','active'],['active','showtime']])('selects %s as %s', async (level,tier) => {
  expect((await room().service.startNfc({target:'tv',level})).tier).toBe(tier);
});
function july() {
  const fixture = room({date:'2026-07-02T20:00:00Z', presets:{'christmas-sacred':{collection:'fixed'}}});
  fixture.selector.themes.christmas = {label:'Christmas',art:'art:christmas-sacred'};
  return fixture;
}
it('pins Christmas art in July', async () => {
  expect(await july().service.startNfc({target:'tv',level:'silent',theme:'christmas'})).toMatchObject({status:'started',ref:'art:christmas-sacred'});
});
it('selects ordinary weekday art automatically', async () => {
  expect((await room({date:'2026-08-05T20:00:00Z'}).service.startNfc({target:'tv',level:'silent'})).ref).toBe('art:general');
});
it.each([['ambient','christmas'],['silent','missing']])('skips unavailable %s/%s', async (level,theme) => {
  expect((await july().service.startNfc({target:'tv',level,theme})).status).toBe('skipped');
});
it('lists public names without waking', async () => {
  const {service,wake} = july();
  const rooms = await service.nfcOptions();
  expect(rooms[0].levels[0]).toEqual({id:'silent',themes:[{id:'christmas',label:'Christmas'}]});
  expect(JSON.stringify(rooms)).not.toContain('art:');
  expect(wake).not.toHaveBeenCalled();
});
it('protects a replacement owner during NFC preflight', async () => {
  const {service,wake} = room({takeoverSecond:true});
  expect((await service.startNfc({target:'tv',level:'silent'})).status).toBe('skipped');
  expect(wake).not.toHaveBeenCalled();
});

it('coalesces identical taps and skips competing intents while a room starts', async () => {
  const {service,wake} = room();
  const tap = (level, theme) => service.startNfc({target:'tv',level,theme});
  const [first, repeat, active, missing] = await Promise.all([
    tap('silent'), tap('silent'), tap('active'), tap('silent','missing'),
  ]);
  expect(first).toMatchObject({status:'started',tier:'art'});
  expect(repeat).toEqual(first);
  expect(active.status).toBe('skipped');
  expect(missing.status).toBe('skipped');
  expect(wake).toHaveBeenCalledTimes(1);
});

it('marks Automatic unavailable for a level offered only by a fixed theme', async () => {
  const {selector,service} = july();
  for (const row of Object.values(selector.programs)) delete row.art;
  const [room] = await service.nfcOptions();
  expect(room.levels[0]).toEqual({id:'silent',automatic:false,themes:[{id:'christmas',label:'Christmas'}]});
});

it('starts the reviewed Showtime queue over Art on explicit remote selection',async()=>{
  const {service,wake}=room({power:'on',initialArt:true});
  expect(await service.start({deviceId:'tv',source:'remote-switch',tier:'showtime'})).toMatchObject({status:'started',tier:'showtime'});
  expect(wake).toHaveBeenCalledWith('tv',{queue:'query:christmas-sacred'},expect.anything());
});
it('leaves a new owner alone during a remote switch',async()=>{
  const {service,wake}=room({power:'on',initialArt:true,takeoverSecond:true});
  expect((await service.start({deviceId:'tv',source:'remote-switch',tier:'showtime'})).status).toBe('skipped');
  expect(wake).not.toHaveBeenCalled();
});
