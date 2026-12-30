// @vitest-environment dayside-dom
// How soon a change is reported. On its own: players other tests leave behind have clocks too.
import { it, expect, vi } from 'vitest';
import { activitiesTakenAs, registerActivity, publishActivities } from '../../../__capabilities/screen-host/browser/publishers/activityStore.js';

it('sends a change within half a second while a clock ticks, and leaves the clock alone to the heartbeat',async()=>{
  vi.useFakeTimers();
  const sent = [];
  vi.stubGlobal('fetch',async (_url,{body})=>{
    const {report} = JSON.parse(body);
    if (report) sent.push({at:Date.now(),report});
    return {ok:true,status:200,json:async()=>({lease:'test',serverTime:Date.now()})};
  });
  const page = current => ({id:'book',schema:'reading.session',focused:true,payload:{workId:'komga:1'},
    progress:[{key:'page',kind:'pages',direction:'up',unit:'pages',current,to:current,total:128,rate:0,advancing:false}]});
  const clock = current => ({id:'clock',schema:'app.running',payload:{appId:'timer'},
    progress:[{key:'time',kind:'elapsed',unit:'seconds',direction:'up',current,rate:1,advancing:true,sampledAt:Date.now()}]});
  const book = registerActivity(page(91));
  const timer = registerActivity(clock(0));
  const stop = publishActivities('tv');
  expect(activitiesTakenAs('tv')).toBe(false);
  const tick = async (ms,from) => {
    for (let t = 0; t < ms; t += 400) { timer.update(clock((from+t)/1000)); await vi.advanceTimersByTimeAsync(400); }
  };
  const pageOf = ({report}) => report.activities.find(({id})=>id==='book').progress[0].current;
  try {
    await vi.advanceTimersByTimeAsync(0);
    const start = Date.now();
    await tick(4800,0);
    expect(sent).toHaveLength(1);
    expect([activitiesTakenAs('tv'),activitiesTakenAs('other')]).toEqual([true,false]);
    await tick(1200,4800);
    expect(sent.map(({at})=>at-start)).toEqual([0,5000]);
    const turned = Date.now();
    book.update(page(92));
    await tick(1200,6000);
    expect(sent.map(pageOf)).toEqual([91,91,92]);
    expect(sent[2].at-turned).toBeLessThanOrEqual(500);
    // Somebody moves the clock: said at once, though nothing else changed.
    const before = sent.length;
    const moved = Date.now();
    await tick(800,600_000);
    expect(sent.length).toBe(before+1);
    expect(sent.at(-1).at-moved).toBeLessThanOrEqual(500);
    // Changes that keep coming go out at most twice a second.
    const many = Date.now();
    for (let n = 93; n < 123; n++) { book.update(page(n)); await vi.advanceTimersByTimeAsync(100); }
    const during = sent.filter(({at})=>at>=many);
    expect(during.length).toBeGreaterThanOrEqual(4);
    expect(during.length).toBeLessThanOrEqual(7);
  } finally {
    book.dispose(); timer.dispose(); stop();
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
