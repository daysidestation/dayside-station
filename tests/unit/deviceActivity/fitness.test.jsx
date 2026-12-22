// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ActivityView } from '../../../__app_modules/media/media/browser/fleet/ActivityView.jsx';
import { DeviceAssignmentLedger } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/DeviceAssignmentLedger.js';
import { exercise } from './roundTrip.jsx';
import { DeviceStatePublisher } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import { project } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { workoutActivity, WorkoutPublisher } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/workoutActivity.js';
import MetricsRecorder from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/MetricsRecorder.js';

const roster = [{id:'rider-a',name:'Sam'}, {id:'rider-b',name:'Lee'}];
const session = {sessionId:'workout-1',startTime:1000,exerciseOrdinal:1,ringsTotal:12};
const samples = [
  {personId:'rider-a',sampledAt:2000,heartRateBpm:136,cadenceRpm:0,rings:7},
  {personId:'rider-b',sampledAt:2000,rings:5},
];

it('fitness contract', () => {
  const workout = workoutActivity(session,roster,samples,2000);
  const {payload} = workout;
  const [rider] = payload.participants;
  const [replacement] = workoutActivity(session,[{id:'rider-a',entityStartTime:2500}],
    [...samples,{personId:'rider-a',sampledAt:3000,rings:0}],3000).payload.participants;
  const afterEnd = workoutActivity({...session,isActive:false},roster,samples,3000) ?? {};
  expect(payload.ringsTotal).toBe(12)
  expect(rider.cadenceRpm).toBe(0)
  expect(replacement.heartRateBpm).toBeUndefined()
  expect(afterEnd.audience).toBeUndefined()
  expect(workout.progress.map(p=>p.key)).toEqual(['elapsed','exercise','rings'])
  expect(replacement.rings).toBe(0);
  expect(workoutActivity({sessionId:'x'},[],samples,2000).payload).toEqual({sessionId:'x'});
  expect(workoutActivity(session,roster,samples,12000).payload.participants).toBeUndefined();
  const guest = workoutActivity(session,[{id:'secret',name:'secret',isGuest:true}],[],2000);
  expect(JSON.stringify(guest)).not.toContain('secret');
  expect(guest.audience.people[0].guest).toBe(true);
});

it('samples while mounted, replays through the client and clears on end alongside video', async () => {
  const metricsRecorder = new MetricsRecorder();
  const now = Date.now();
  const live = {...session,startTime:now-5000,metricsRecorder,roster,
    treasureBox:{summary:{totalRings:12},getPerUserTotals:()=>new Map([['rider-a',7],['rider-b',5]])}};
  const owner = () => <><DeviceStatePublisher deviceId="tv" appId="fitness"/>
    <WorkoutPublisher session={live} roster={live.roster}/></>;
  const reader = {canView:()=>true,canViewPerson:()=>true,canViewMeasurements:()=>true};
  let stop, summary;
  const trace = await exercise(owner(),[
    async ({registry})=>{
      metricsRecorder.recordActivitySample('rider-a','strap',{heartRate:136,timestamp:now,raw:'secret'});
      metricsRecorder.recordActivitySample('rider-a','bike',{cadence:82,timestamp:now});
      stop = registry.registerPlayerSession({player:{getState:()=> 'playing'},item:{contentId:'film',format:'video'}});
      await vi.advanceTimersByTimeAsync(5000);
    },
    ({service})=>{
      const snapshot = service.current('tv');
      summary = project(snapshot,reader,'summary');
      expect(summary.activities[0].payload).toEqual({sessionId:summary.activities[0].id,riderCount:2});
      expect(summary.activities[0].audience).toBeUndefined();
      const audienceOnly = project(snapshot,{canView:()=>true,canViewPerson:id=>id==='rider-b'},'summary');
      expect(audienceOnly.activities[0].payload.riderCount).toBe(1);
      for (const mode of ['summary','detail']) {
        const safe = project(snapshot,{canView:()=>true},mode);
        expect(JSON.stringify(safe)).not.toMatch(/Sam|rider-a|workout-1|rings|participants|heartRateBpm|riderCount/);
        expect(safe.activities.some(e=>e.label==='Workout')).toBe(true);
      }
      reader.canViewMeasurements = id => id === 'rider-b';
    },
    ({view})=>{
      reader.canViewMeasurements = ()=>true;
      live.roster = [{id:'rider-b',entityStartTime:Date.now()}];
      metricsRecorder.recordActivitySample('rider-b','strap',{heartRate:155,timestamp:now+100});
      view.rerender(owner());
    },
    ({view})=>{live.isActive=false;view.rerender(owner());},
    ()=>stop(),
  ],{reader});
  const compact = render(<ActivityView snapshot={summary} compact/>);
  expect(compact.container.textContent).toContain('2 riders');
  compact.unmount();
  expect(trace.compact[0]).toContain('2 riders');
  expect(trace.detail[1]).toContain('12 rings');
  expect(trace.detail[1]).toMatch(/136 bpm.*82 rpm.*7 rings.*5 rings/);
  expect(trace.detail[2]).not.toMatch(/136 bpm|82 rpm|7 rings|12 rings/);
  expect(trace.detail[3]).not.toMatch(/Sam|155 bpm|136 bpm|12 rings/);
  expect(trace.detail[4]).not.toContain('Workout');
  expect(trace.playingCounts[4]).toBe(1);
  expect(trace.legacy.some(s=>s.audience?.people?.length===2)).toBe(true);
  expect(trace.legacy.at(-1).audience).toBeUndefined();
  expect(JSON.stringify(trace.legacy)).not.toMatch(/heartRateBpm|cadenceRpm|ringsTotal/);
  expect(JSON.stringify(trace.wire)).not.toContain('secret');
});

it('rejects a delayed controller packet when a rider returns without a ledger row', () => {
  const recorder = new MetricsRecorder();
  const now = Date.now();
  recorder.recordActivitySample('a','strap',{timestamp:now-2000,heartRate:136});
  recorder.recordActivitySample('b','strap',{timestamp:now-1000,heartRate:136});
  expect(recorder.activitySamples()).toEqual([]);
  recorder.recordActivitySample('b','strap',{timestamp:Date.now(),heartRate:120});
  expect(recorder.activitySamples()).toMatchObject([{personId:'b',heartRateBpm:120}]);
  recorder.reset();
  expect(recorder.activitySamples()).toEqual([]);
});

it('resamples without React changes and drops stale vitals while keeping cumulative rings',async()=>{
  const metricsRecorder = new MetricsRecorder();
  const live = {...session,metricsRecorder,roster,treasureBox:{
    summary:{totalRings:7},getPerUserTotals:()=>new Map([['rider-a',7]])}};
  const owner = <><DeviceStatePublisher deviceId="tv" appId="fitness"/>
    <WorkoutPublisher session={live} roster={roster}/></>;
  const reader = {canView:()=>true,canViewPerson:()=>true,canViewMeasurements:()=>true};
  const trace = await exercise(owner,[
    async ()=>{
      metricsRecorder.recordActivitySample('rider-a','bike',{timestamp:Date.now(),cadence:0});
      await vi.advanceTimersByTimeAsync(5000);
    },
    ()=>vi.advanceTimersByTimeAsync(10000),
  ],{reader});
  expect(trace.detail[0]).not.toContain('rpm');
  expect(trace.detail[1]).toContain('0 rpm');
  expect(trace.detail[2]).not.toContain('rpm');
  expect(trace.detail[2]).toContain('7 rings');
});

it('binds accepted ANT readings to their source time before the heartbeat',async()=>{
  const {FitnessSession} = await import('../../../__app_modules/wellness/fitness/browser/hooks/fitness/FitnessSession.js');
  vi.useFakeTimers();
  try {
    const live = new FitnessSession();
    live.userManager.configure({primary:[{id:'rider-a',name:'Sam',hr_device_id:'strap'}]},[]);
    live.ensureStarted({force:true,reason:'test'});
    const now = Date.now();
    const packet = {topic:'fitness',type:'ant',deviceId:'strap',profile:'HR',
      timestamp:new Date(now).toISOString(),data:{ComputedHeartRate:136}};
    vi.advanceTimersByTime(100);
    for (let i=0;i<4;i++) live.ingestData(packet);
    expect(live.metricsRecorder.activitySamples(live.userManager)).toEqual([
      {personId:'rider-a',sampledAt:now,heartRateBpm:136},
    ]);
  } finally { vi.useRealTimers(); }
});

it('starts a new membership interval on reentry even without an entity timestamp',async()=>{
  const metricsRecorder = new MetricsRecorder();
  const live = {...session,metricsRecorder};
  const owner = members => <><DeviceStatePublisher deviceId="tv" appId="fitness"/>
    <WorkoutPublisher session={live} roster={members}/></>;
  metricsRecorder.recordActivitySample('rider-a','strap',{timestamp:Date.now(),heartRate:136});
  const trace = await exercise(owner(roster),[
    ({view})=>view.rerender(owner([])),
    ({view})=>view.rerender(owner(roster)),
  ],{reader:{canView:()=>true,canViewPerson:()=>true,canViewMeasurements:()=>true}});
  expect(trace.detail[0]).toContain('136 bpm');
  expect(trace.detail[1]).not.toContain('Sam');
  expect(trace.detail[2]).toContain('Sam');
  expect(trace.detail[2]).not.toContain('136 bpm');
});

it.each(['remove','sync'])('guards the first eligible reading after ledger %s without any recorded owner',async mode=>{
  const {FitnessSession} = await import('../../../__app_modules/wellness/fitness/browser/hooks/fitness/FitnessSession.js');
  vi.useFakeTimers();
  try {
    const live = new FitnessSession();
    const ledger = new DeviceAssignmentLedger();
    live.userManager.setAssignmentLedger(ledger);
    live.userManager.configure({primary:[{...roster[0],hr_device_id:'strap'}]},[]);
    live.ensureStarted({force:true,reason:'test'});
    const packet = {topic:'fitness',type:'ant',deviceId:'strap',profile:'HR',
      timestamp:new Date().toISOString(),data:{ComputedHeartRate:136}};
    for (let i=0;i<3;i++) live.ingestData(packet);
    expect(live.metricsRecorder.activitySamples(live.userManager)).toEqual([]);
    const record = vi.spyOn(live.metricsRecorder,'recordActivitySample');
    ledger.upsert({deviceId:'strap',occupantId:'temp'});
    vi.advanceTimersByTime(25);
    packet.timestamp = new Date().toISOString();
    vi.advanceTimersByTime(25);
    if (mode==='remove') ledger.remove('strap');
    else ledger.syncFromAssignments([]);
    live.ingestData(packet);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][3]).toBe(Date.now());
    expect(live.metricsRecorder.activitySamples(live.userManager)).toEqual([]);
    const read = () => workoutActivity(live,roster,live.metricsRecorder.activitySamples(live.userManager),Date.now());
    expect(read().audience.people[0].id).toBe('rider-a');
    expect(read().payload.participants).toBeUndefined();
    vi.advanceTimersByTime(25);
    live.ingestData({...packet,timestamp:new Date().toISOString()});
    expect(read().payload.participants).toMatchObject([{personId:'rider-a',heartRateBpm:136}]);
  } finally { vi.useRealTimers(); }
});
