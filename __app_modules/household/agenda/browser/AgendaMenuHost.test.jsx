import React from 'react';
import {render,screen,waitFor,fireEvent} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {AgendaMenuHost} from './AgendaMenuHost.jsx';
vi.mock('../../../media/media/browser/menu.mjs',()=>({default:({rootMenu,onActivityStart,onActivityReturn})=><div><div>{rootMenu.title}</div><button onClick={()=>onActivityStart(rootMenu)}>start activity</button><button onClick={()=>onActivityReturn()}>end activity</button></div>}));
it('fetches the dated menu with the participant protocol and established auth',async()=>{
 localStorage.setItem('ds_token','token');
 const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({id:'agenda:series/plans/p',title:'Dated plan',items:[]})});
 render(<AgendaMenuHost contentId="agenda:series/current" fetcher={fetcher}/>);
 expect(await screen.findByText('Dated plan')).toBeTruthy();
 await waitFor(()=>expect(fetcher).toHaveBeenCalledWith('/api/v1/list/agenda/series/current',expect.objectContaining({headers:expect.objectContaining({'X-Daylight-Participant-Launch-Version':'1',Authorization:'Bearer token'})})));
 localStorage.removeItem('ds_token');
});

it('ignores a stale load when the requested content changes',async()=>{
 let resolveOld;
 const fetcher=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;})).mockResolvedValueOnce({ok:true,json:async()=>({id:'agenda:s/plans/new',title:'New',items:[]})});
 const view=render(<AgendaMenuHost contentId="agenda:s/current" fetcher={fetcher}/>);
 view.rerender(<AgendaMenuHost contentId="agenda:s/plans/new" fetcher={fetcher}/>);
 expect(await screen.findByText('New')).toBeTruthy();
 resolveOld({ok:true,json:async()=>({id:'agenda:s/plans/old',title:'Old',items:[]})});
 await waitFor(()=>expect(screen.queryByText('Old')).toBeNull());
 expect(screen.getByText('New')).toBeTruthy();
});

const menu=(id,title,extra={})=>({ok:true,json:async()=>({id,title,items:[],...extra})});
const fallback=()=>menu('agenda:s/plans/old',"Fallback",{notice:"Showing Sun Jan 6's list",pendingList:true});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

it('asks again on a backoff while its list is on its way, then shows the current list',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback()).mockResolvedValueOnce(fallback()).mockResolvedValueOnce(menu('agenda:s/plans/new','Tonight'));
 render(<AgendaMenuHost contentId="agenda:s/current" fetcher={fetcher} pendingListRetryMs={[20,40]}/>);
 expect(await screen.findByText('Fallback')).toBeTruthy();
 expect(await screen.findByText('Tonight',{},{timeout:2000})).toBeTruthy();
 expect(fetcher).toHaveBeenCalledTimes(3);
 // Every retry asks for the series' current list, never the fallback's dated list.
 for (const [url] of fetcher.mock.calls) expect(url).toBe('/api/v1/list/agenda/s/current');
 await sleep(150);
 expect(fetcher).toHaveBeenCalledTimes(3);
});

it('keeps the fallback on screen when a retry fails, and keeps asking',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(menu('agenda:s/plans/new','Tonight'));
 render(<AgendaMenuHost contentId="agenda:s/current" fetcher={fetcher} pendingListRetryMs={[20]}/>);
 expect(await screen.findByText('Fallback')).toBeTruthy();
 expect(await screen.findByText('Tonight',{},{timeout:2000})).toBeTruthy();
 expect(screen.queryByRole('alert')).toBeNull();
});

it('never swaps the menu out from under a running activity',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback()).mockResolvedValue(menu('agenda:s/plans/new','Tonight'));
 render(<AgendaMenuHost contentId="agenda:s/current" fetcher={fetcher} pendingListRetryMs={[30]}/>);
 expect(await screen.findByText('Fallback')).toBeTruthy();
 fireEvent.click(screen.getByText('start activity'));
 await sleep(120);
 expect(screen.getByText('Fallback')).toBeTruthy();
 expect(fetcher).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByText('end activity'));
 expect(await screen.findByText('Tonight',{},{timeout:2000})).toBeTruthy();
 expect(fetcher.mock.calls.at(-1)[0]).toBe('/api/v1/list/agenda/s/current');
});
