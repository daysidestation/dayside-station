import { recordReplay } from './replayEvidence.mjs';
import React from 'react';
import { ActivityView } from '../../../__app_modules/media/media-library/browser/fleet/ActivityView.jsx';
import { vi, expect } from 'vitest';
import { render, act } from '@testing-library/react';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import { DeviceSessionApiService } from '../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs';
import { project } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { readSnapshot, validateReport } from '../../../shared/contracts/device-activity/registry.mjs';
import { getPlayerSessionRegistry } from '../../../__capabilities/playback/browser/sessions/playerSessionRegistry.js';
import { wsService } from '../../../frontend/src/services/WebSocketService.js';

// The HTTP and WebSocket boundaries are in memory. Both the actual legacy
// broadcast and the full producer replacement feed the same service.
export async function exercise(owner,steps,{deviceId='tv',status=200,reader={canView:()=>true,canViewItem:()=>true}}={}) {
  vi.useFakeTimers();
  let service = new DeviceActivityService();
  const registry = getPlayerSessionRegistry();
  const trace = {frames:[],compact:[],detail:[],wire:[],legacy:[],primary:[],playingCounts:[]};
  const sessions = new DeviceSessionApiService({sessionControl:{
    knownDeviceIds:()=>[deviceId],getSnapshot:()=>({online:true,snapshot:trace.legacy.at(-1)}),
  }});
  const replay = () => readSnapshot(JSON.stringify(project(service.current(deviceId),reader,'detail')));
  const restart = () => { service = new DeviceActivityService(); };
  const answer = next => { status = next; };
  let generation = 0;
  const connections = new Set();
  const connect = status => connections.forEach(fn=>fn(status));
  const errors = [];
  vi.spyOn(wsService,'onStatusChange').mockImplementation(fn=>{
    connections.add(fn);
    fn({connected:true});
    return ()=>connections.delete(fn);
  });
  vi.spyOn(wsService,'send').mockImplementation(msg=>{
    if (!msg.snapshot) return;
    trace.legacy.push(msg.snapshot);
    service.observeLegacy({deviceId,snapshot:msg.snapshot});
  });
  vi.stubGlobal('fetch',async (url,{body})=>{
    try {
      expect(new URL(url).pathname).toBe('/api/v1/device/'+encodeURIComponent(deviceId)+'/activities');
      const data = JSON.parse(body);
      expect(data.protocol).toBe('device-activities.v1');
      if (status !== 200) return {ok:false,status};
      if (data.action === 'open') {
        const lease = service.open({deviceId,slot:data.slot,instanceId:data.instanceId,connectionId:'test',generation:++generation});
        return {ok:true,json:()=>({lease,serverTime:Date.now()})};
      }
      expect(data.action).toBe('replace');
      if (!service.owns(data.lease,'test')) return {ok:false,status:403,json:()=>({code:'ACTIVITY_LEASE_LOST'})};
      trace.wire.push(validateReport(data.report));
      const {revision} = service.replace(data.lease,data.revision,data.report);
      return {ok:true,json:()=>({revision})};
    } catch (e) { errors.push(e); throw e; }
  });
  let view;
  try {
    view = render(owner);
    for (const step of [()=>{},...steps]) {
      await act(async()=>{await step({view,registry,service,trace,restart,answer});});
      await act(async()=>vi.advanceTimersByTimeAsync(501));
      if (errors.length) throw errors[0];
      const frame = replay();
      trace.frames.push(frame);
      const client = render(<ActivityView snapshot={frame} compact/>);
      trace.compact.push(client.container.textContent);
      client.rerender(<ActivityView snapshot={frame}/>);
      trace.detail.push(client.container.textContent);
      client.unmount();
      recordReplay(frame);
      const p = frame.activities.find(e=>e.primary);
      trace.primary.push(p?.payload.appId ?? p?.payload.currentItem?.contentId ?? p?.id ?? null);
      trace.playingCounts.push(sessions.playing().length);
      if (!trace.liveIds && frame.activities.length > 1) {
        trace.liveIds = frame.activities.map(e=>e.id);
        const before = trace.wire.length;
        connect({connected:false});
        connect({connected:true});
        await vi.advanceTimersByTimeAsync(0);
        expect(trace.wire.length).toBeGreaterThan(before);
        trace.reconnectedIds = replay().activities.map(e=>e.id);
      }
    }
    return trace;
  } finally {
    view?.unmount();
    await vi.advanceTimersByTimeAsync(0);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
}
