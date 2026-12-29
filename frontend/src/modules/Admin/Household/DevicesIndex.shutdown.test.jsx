import React from 'react';
import {it,expect,vi,afterEach} from 'vitest';
import {act,fireEvent,render,screen,cleanup} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {MemoryRouter} from 'react-router-dom';
import express from 'express';
import request from 'supertest';
import {createAdminHouseholdRouter} from '../../../../../__backend/src/4_api/v1/routers/admin/household.mjs';
import {ShutdownService} from '../../../../../__backend/src/3_applications/shutdown/ShutdownService.mjs';
const api=vi.hoisted(()=>vi.fn());
vi.mock('../../../lib/api.mjs',()=>({DaysideAPI:api}));
import DevicesIndex from './DevicesIndex.jsx';
afterEach(()=>{cleanup();api.mockReset();});
it('renders actual legacy admin diagnostics with consumer evidence and top-level incident failure',async()=>{
 let state=null;const service=new ShutdownService({repo:{read:async()=>({state}),save:async value=>{state=value;}},getPolicy:()=>({targets:['school:portal'],durationSeconds:1800}),notifier:{publishState(){}},portal:{setLockdown:async()=>({ok:false,code:'CAPABILITY_UNAVAILABLE'})},incidentReporter:{observe:async()=>{throw Error('disk unavailable');}},logger:{warn(){}}});
 await service.activate({now:1000});
 const app=express();app.use((req,res,next)=>{req.householdId='home';next();});app.use('/api/v1/admin/household',createAdminHouseholdRouter({householdAdminService:{listDevices:()=>[]},shutdownDiagnostics:{householdId:'home',read:()=>service.diagnostics(6000)}}));
 api.mockImplementation(async path=>{const response=await request(app).get(path);if(response.status!==200)throw Error('Unavailable');return response.body;});
 render(<MantineProvider><MemoryRouter><DevicesIndex/></MemoryRouter></MantineProvider>);
 expect(await screen.findByText(/portal.*Buttons: unverified/i)).toBeTruthy();
 expect(screen.getByText('Incident reporting unavailable')).toBeTruthy();expect(screen.getByText('Timed Stop requested')).toBeTruthy();
 expect(api).toHaveBeenCalledWith('/api/v1/admin/household/shutdown/status', {}, 'GET', { signal: expect.any(AbortSignal) });
});

it('lets interval reads finish and replaces a held read on foreground return', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const pending = [];
  api.mockImplementation((path, _body, _method, requestOptions) => path.endsWith('/shutdown/status')
    ? new Promise(resolve => pending.push({ resolve, signal: requestOptions.signal }))
    : Promise.resolve({ devices: [] }));
  try {
    const view = render(<MantineProvider><MemoryRouter><DevicesIndex /></MemoryRouter></MantineProvider>);
    await act(async () => vi.advanceTimersByTime(4000));
    expect(pending).toHaveLength(0);
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    expect(pending).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(2000));
    expect(pending).toHaveLength(1);
    expect(pending[0].signal.aborted).toBe(false);
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    expect(pending).toHaveLength(2);
    expect(pending[0].signal.aborted).toBe(true);
    await act(async () => pending[1].resolve({ mode: 'legacy', locked: true }));
    await act(async () => pending[0].resolve({ mode: 'legacy', locked: false }));
    expect(screen.getByText('Timed Stop requested')).toBeVisible();
    view.unmount();
    await act(async () => vi.advanceTimersByTime(4000));
    expect(pending).toHaveLength(2);
  } finally {
    visibility.mockRestore();
    vi.useRealTimers();
  }
});

it('shows an active break and ends it with a release then refetch',async()=>{
 let active=[{deviceId:'portal',lockedUntil:'2026-12-17T18:04:00.000Z',kind:'key-burst',hold:false},{deviceId:'tv',lockedUntil:'2026-12-18T08:00:00.000Z',kind:'code-rejected',hold:true}];
 api.mockImplementation(async(path,_b,method)=>{
  if(path.endsWith('/shutdown/cooldowns'))return {cooldowns:active};
  if(path.endsWith('/release')){active=active.filter(c=>c.deviceId!=='portal');return {released:true};}
  if(path.endsWith('/shutdown/status'))return {mode:'legacy',locked:false};
  return {devices:[]};
 });
 render(<MantineProvider><MemoryRouter><DevicesIndex/></MemoryRouter></MantineProvider>);
 expect(await screen.findByText(/portal: Break until .*button-mashing/)).toBeTruthy();
 expect(screen.getByText(/tv: Break for the rest of the day .*code-guessing/)).toBeTruthy();
 await act(async()=>{fireEvent.click(screen.getAllByText('End break')[0]);});
 expect(api).toHaveBeenCalledWith('/api/v1/admin/household/shutdown/cooldowns/portal/release',{},'POST');
 await vi.waitFor(()=>expect(screen.queryByText(/portal: Break/)).toBeNull());
 expect(screen.getByText(/tv: Break/)).toBeTruthy();
});

it('keeps a running break listed when a read gets no answer, and drops it when refused',async()=>{
 let failure=null;
 api.mockImplementation(async path=>{
  if(path.endsWith('/shutdown/cooldowns')){if(failure)throw failure;return {cooldowns:[{deviceId:'portal',lockedUntil:'2026-12-17T18:04:00.000Z',kind:'key-burst',hold:false}]};}
  if(path.endsWith('/shutdown/status'))return {mode:'legacy',locked:false};
  return {devices:[]};
 });
 render(<MantineProvider><MemoryRouter><DevicesIndex/></MemoryRouter></MantineProvider>);
 expect(await screen.findByText(/portal: Break until/)).toBeTruthy();
 const reads=()=>api.mock.calls.filter(([path])=>path.endsWith('/shutdown/cooldowns')).length;
 const again=async()=>{const from=reads();await vi.waitFor(()=>expect(reads()).toBeGreaterThan(from),{timeout:4000});await act(async()=>{});};
 failure=Object.assign(new Error('restarting'),{status:503});
 await again();
 expect(screen.getByText(/portal: Break until/)).toBeTruthy();
 failure=Object.assign(new Error('forbidden'),{status:403});
 await again();
 expect(screen.queryByText(/portal: Break/)).toBeNull();
},12000);
