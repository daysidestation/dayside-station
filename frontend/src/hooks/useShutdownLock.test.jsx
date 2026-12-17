import {it,expect,vi,afterEach} from 'vitest';
import {renderHook,waitFor,cleanup} from '@testing-library/react';
vi.mock('../services/WebSocketService.js',()=>({wsService:{subscribe:()=>()=>{}}}));
import {useShutdownLock} from './useShutdownLock.js';
afterEach(()=>{cleanup();vi.unstubAllGlobals();localStorage.clear();});
it('retains enforcement diagnostics while preserving the finite cached blackout lock',async()=>{
 const lockedUntil=new Date(Date.now()+60000).toISOString(),enforcement={incidentReportingError:'INCIDENT_REPORTING_UNAVAILABLE',consumers:[{deviceId:'portal',acknowledged:false}]};
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({locked:true,lockedUntil,enforcement})})));
 const {result}=renderHook(()=>useShutdownLock('school:portal'));await waitFor(()=>expect(result.current.locked).toBe(true));expect(result.current.enforcement).toEqual(enforcement);
 expect(JSON.parse(localStorage.getItem('dayside.shutdown.school:portal'))).toEqual({locked:true,lockedUntil,source:null,hold:false,kind:null,timezone:null});
});
it('keeps the friction source, hold, kind and timezone in state and in the cache',async()=>{
 const lockedUntil=new Date(Date.now()+60000).toISOString(),body={locked:true,lockedUntil,source:'friction',hold:true,kind:'ime-toggle-burst',timezone:'America/Los_Angeles'};
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>body})));
 const {result}=renderHook(()=>useShutdownLock('school:portal'));await waitFor(()=>expect(result.current.source).toBe('friction'));
 expect(result.current).toMatchObject({hold:true,kind:'ime-toggle-burst',timezone:'America/Los_Angeles'});
 expect(JSON.parse(localStorage.getItem('dayside.shutdown.school:portal'))).toEqual(body);
});
it('a reload starts from the cached friction lock before the server answers',()=>{
 const lockedUntil=new Date(Date.now()+60000).toISOString(),cached={locked:true,lockedUntil,source:'friction',hold:false,kind:'mash',timezone:null};
 localStorage.setItem('dayside.shutdown.school:portal',JSON.stringify(cached));
 vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})));
 const {result}=renderHook(()=>useShutdownLock('school:portal'));
 expect(result.current).toMatchObject(cached);
});
