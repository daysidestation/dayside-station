import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { AmbienceRemote } from './AmbienceRemote.mjs';
const actions = Object.fromEntries(['toggle','track_previous','track_next','volume_up','volume_down',...[1,2].flatMap(n=>['initial_press','short_release','double_press','long_press','long_release'].map(x=>`dots_${n}_${x}`))].map(x=>[`raw_${x}`,x]));
function fixture() {
  let screen={power:'off',scene:{kind:'home',ready:true},state:'stopped'}; let seq=0;
  const start=vi.fn(async()=>({status:'started'}));
  const transport=vi.fn(async()=>{}), input=vi.fn(async()=>{}), volume=vi.fn(async()=>{});
  const remote = new AmbienceRemote({selector:{device:'tv',controller:{mqtt_topic:'room',arm_ms:600000,settle_ms:500,actions}},service:{start},readScreen:async()=>screen,sessions:{transport,input},fleet:{volume},clock:Date,timers:globalThis,newId:()=>`id-${++seq}`,logger:{info(){}}});
  return {remote,start,transport,input,volume,setScreen:s=>{screen=s;}, feed:async (...events)=>{for(const event of events) await remote.handleAction('room',`raw_${event}`);}, settle:async()=>{await vi.advanceTimersByTimeAsync(500);}};
}
beforeEach(()=>vi.useFakeTimers()); afterEach(()=>vi.useRealTimers());
describe('AmbienceRemote',()=>{
  it.each([[1,'active'],[2,'showtime']])('quick Play uses dot %i once',async(n,tier)=>{
    const {remote,start,feed,settle}=fixture();
    await feed(`dots_${n}_initial_press`,`dots_${n}_short_release`,'toggle'); await settle();
    expect(start).toHaveBeenCalledWith({deviceId:'tv',source:'remote',tier});
    expect(remote.status()).toEqual({tier:'art',expiresAt:null});
  });
  it.each([1,2])('double and hold on dot %i do not arm',async n=>{
    const f=fixture();f.setScreen({power:'on',scene:{kind:'media',ready:true},state:'playing'});
    await f.feed(`dots_${n}_initial_press`,`dots_${n}_short_release`,`dots_${n}_initial_press`,`dots_${n}_double_press`,`dots_${n}_short_release`); await f.settle();
    expect(f.start).toHaveBeenCalledTimes(1);expect(f.start).toHaveBeenCalledWith({deviceId:'tv',source:'step-back',tier:'art'});
    await f.feed(`dots_${n}_initial_press`,`dots_${n}_long_press`,`dots_${n}_long_release`);await f.settle();expect(f.remote.status().tier).toBe('art');
  });
  it('retains a failed arm until it expires',async()=>{
    const f=fixture();f.start.mockResolvedValue({status:'failed'});await f.feed('dots_1_short_release','toggle');await f.settle();
    expect(f.remote.status().tier).toBe('active');await vi.advanceTimersByTimeAsync(600000);expect(f.remote.status()).toEqual({tier:'art',expiresAt:null});
  });
  it.each([['playing','pause'],['paused','play']])('routes toggle on a %s film once',async(state,action)=>{
    const f=fixture();f.setScreen({power:'on',scene:{kind:'media',ready:true},state});await f.feed('toggle');
    expect(f.transport).toHaveBeenCalledWith('tv',expect.objectContaining({action}));expect(f.start).not.toHaveBeenCalled();
  });
  it('ignores unmapped and wrong-topic actions and drops pending gestures on disconnect',async()=>{
    const f=fixture(); await f.remote.handleAction('other','raw_toggle');await f.remote.handleAction('room','toggle');
    await f.feed('dots_1_short_release');f.remote.disconnect();await f.settle();
    expect(f.remote.status().tier).toBe('art');expect(f.start).not.toHaveBeenCalled();
  });
});

it('routes art double to Home and off or unknown power double nowhere', async()=>{
  const f=fixture();f.setScreen({power:'on',scene:{kind:'art',ready:true},state:'playing'});
  await f.feed('dots_1_double_press');expect(f.input).toHaveBeenCalledTimes(1);
  f.setScreen({power:'off'});await f.feed('dots_1_double_press');
  f.setScreen({power:'unknown'});await f.feed('dots_1_double_press','toggle');
  expect(f.input).toHaveBeenCalledTimes(1);expect(f.start).not.toHaveBeenCalled();
});
it('routes skips and one hardware volume step while on',async()=>{
  const f=fixture();f.setScreen({power:'on',scene:{kind:'media',ready:true},state:'paused'});
  await f.feed('track_previous','track_next','volume_up','volume_down');
  expect(f.transport.mock.calls.map(([,x])=>x.action)).toEqual(['skipPrev','skipNext']);
  expect(f.volume.mock.calls.map(([,x])=>x)).toEqual(['+','-']);
});
it('does not clear a newer arm when an earlier start completes',async()=>{
  const f=fixture();let finish; f.start.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  await f.feed('dots_1_short_release'); await f.settle();
  const old=f.remote.handleAction('room','raw_toggle'); await Promise.resolve(); await Promise.resolve();
  await f.feed('dots_2_short_release'); await f.settle();
  finish({status:'started'});await old;
  expect(f.remote.status().tier).toBe('showtime');
});

it('ignores volume and transport with stale scene state', async()=>{
  const f=fixture();f.setScreen({power:'on',scene:null,state:'playing'});
  await f.feed('volume_up','track_next','toggle');
  expect(f.volume).not.toHaveBeenCalled();expect(f.transport).not.toHaveBeenCalled();
});
it('a double cancels pending singles on both dots',async()=>{
  const f=fixture();await f.feed('dots_1_short_release','dots_2_double_press');await f.settle();
  expect(f.remote.status().tier).toBe('art');
});

it('does not infer a single from an initial press or a held gesture',async()=>{
  const f=fixture();await f.feed('dots_1_initial_press');await f.settle();
  await f.feed('dots_2_initial_press','dots_2_long_press','dots_2_long_release','dots_2_short_release');await f.settle();
  expect(f.remote.status()).toEqual({tier:'art',expiresAt:null});expect(f.start).not.toHaveBeenCalled();
});

it('defers Play between an initial press and its release, then uses that dot', async()=>{
  const f=fixture();await f.feed('dots_1_initial_press','toggle');
  expect(f.start).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);await f.feed('dots_1_short_release');await f.settle();
  expect(f.start).toHaveBeenCalledWith({deviceId:'tv',source:'remote',tier:'active'});
});
it('bounds Play deferral if the initial press has no release', async()=>{
  const f=fixture();await f.feed('dots_1_initial_press','toggle');
  expect(f.start).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(2000);
  expect(f.start).toHaveBeenCalledWith({deviceId:'tv',source:'remote',tier:'art'});
});

it('preserves each Play press while the dot gesture settles',async()=>{
  const f=fixture();await f.feed('dots_1_initial_press','toggle','toggle','dots_1_short_release');await f.settle();
  expect(f.start).toHaveBeenCalledTimes(2);
  expect(f.start.mock.calls.map(([r])=>r.tier)).toEqual(['active','art']);
});
it('waits for a slow release before using the armed tier',async()=>{
  const f=fixture();await f.feed('dots_1_initial_press','toggle');await vi.advanceTimersByTimeAsync(900);
  expect(f.start).not.toHaveBeenCalled();await f.feed('dots_1_short_release');await f.settle();
  expect(f.start).toHaveBeenCalledWith({deviceId:'tv',source:'remote',tier:'active'});
});
it('logs a gesture outcome with resulting arm state',async()=>{
  const info=vi.fn(); const selector={device:'tv',controller:{mqtt_topic:'room',arm_ms:600000,settle_ms:500,actions}};
  const remote=new AmbienceRemote({selector,service:{start:async()=>({status:'started'})},readScreen:async()=>({power:'off'}),sessions:{},fleet:{},clock:Date,timers:globalThis,logger:{info}});
  await remote.handleAction('room','raw_toggle');
  expect(info).toHaveBeenCalledWith('ambience.gesture',expect.objectContaining({action:'toggle',tier:'art',expiresAt:null,outcome:expect.any(String)}));
});

it('logs the completed short gesture and resulting armed tier', async()=>{
  const info=vi.fn(); const selector={device:'tv',controller:{mqtt_topic:'room',arm_ms:600000,settle_ms:500,actions}};
  const remote=new AmbienceRemote({selector,service:{},readScreen:async()=>({power:'off'}),sessions:{},fleet:{},clock:Date,timers:globalThis,logger:{info}});
  await remote.handleAction('room','raw_dots_1_short_release');await vi.advanceTimersByTimeAsync(500);
  expect(info).toHaveBeenCalledWith('ambience.gesture',expect.objectContaining({action:'dots_1_short_release',outcome:'armed',tier:'active',expiresAt:expect.any(Number)}));
});
