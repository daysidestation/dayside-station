import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {MenuNavigationProvider} from '../../../../__capabilities/screen-host/browser/menu-context.mjs';
import {ScreenOverlayProvider} from '../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import {AgendaMenuHost} from './AgendaMenuHost.jsx';
vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({...(await original()),DaysideAPI:vi.fn().mockResolvedValue({})}));
vi.mock('../../../media/media-library/browser/menu/LaunchCard.jsx',()=>({default:()=> <div>External activity</div>}));
vi.mock('../../../media/media-library/browser/menu/PlexMenuRouter.jsx',()=>({PlexMenuRouter:()=>null}));
vi.mock('../../../media/media-library/browser/surround-host.mjs',()=>({default:({children})=>children}));
vi.mock('../../../media/media-library/browser/playback.mjs',()=>({default:({clear})=><button onClick={clear}>Close player</button>,PlayerOverlayLoading:()=>null}));

// A screen opened on a series whose current list is still being written gets
// a fallback (`pendingList`) and asks again until the list arrives. These run
// the real menu stack and menu view.
const reply=(id,items,extra={})=>({ok:true,json:async()=>({id,title:id,items,navigationPolicy:'return-to-selected',disableAutoCountdown:true,...extra})});
const row=(uid,label,extra={})=>({uid,label,play:{contentId:`fake:${uid}`},...extra});
const fallback=(items=[row('a','Old row')])=>reply('agenda:s/plans/old',items,{notice:"Showing Sun Jan 6's list",pendingList:true});
const tonight=(items=[row('n','New row')])=>reply('agenda:s/plans/new',items);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const host=props=>render(<MenuNavigationProvider><ScreenOverlayProvider><AgendaMenuHost contentId="agenda:s/current" {...props}/></ScreenOverlayProvider></MenuNavigationProvider>);
const urls=fetcher=>fetcher.mock.calls.map(([url])=>url);

it('asks again on a backoff while its list is on its way, then shows the current list',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback()).mockResolvedValueOnce(fallback()).mockResolvedValueOnce(tonight());
 host({fetcher,pendingListRetryMs:[20,40]});
 expect(await screen.findByText('Old row')).toBeTruthy();
 expect(await screen.findByText('New row',{},{timeout:2000})).toBeTruthy();
 // Every retry asks for the series' current list, never the fallback's dated list.
 expect(urls(fetcher)).toEqual(Array(3).fill('/api/v1/list/agenda/s/current'));
 await sleep(150);
 expect(fetcher).toHaveBeenCalledTimes(3);
});

it('keeps the fallback on screen when a retry fails, and keeps asking',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(tonight());
 host({fetcher,pendingListRetryMs:[20]});
 expect(await screen.findByText('Old row')).toBeTruthy();
 expect(await screen.findByText('New row',{},{timeout:2000})).toBeTruthy();
 expect(screen.queryByRole('alert')).toBeNull();
});

it('asks nothing while an activity runs, and after it returns asks the current list again until it arrives',async()=>{
 // Pending until the activity has returned and been asked once more; then written.
 let returned=false,afterReturn=0;
 const fetcher=vi.fn(async()=>{if(returned && ++afterReturn>1) return tonight();return fallback();});
 host({fetcher,pendingListRetryMs:[30]});
 fireEvent.click(await screen.findByText('Old row'));
 const close=await screen.findByText('Close player');
 const before=fetcher.mock.calls.length;
 await sleep(150);
 expect(fetcher).toHaveBeenCalledTimes(before);
 returned=true;
 fireEvent.click(close);
 expect(await screen.findByText('New row',{},{timeout:2000})).toBeTruthy();
 // The return refresh found it still pending; a retry after it found it written.
 expect(afterReturn).toBe(2);
 for (const url of urls(fetcher)) expect(url).toBe('/api/v1/list/agenda/s/current');
});

it('goes on asking after a participant launch is backed out of',async()=>{
 const launchable=row('a','Old row',{participantLaunches:{play:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'x'}}});
 const fetcher=vi.fn().mockResolvedValueOnce(fallback([launchable]));
 const client={inspect:vi.fn().mockResolvedValue({schema:'participant-launch-options/v1',ready:true,consumer:{id:'neutral',version:1},confirmation:'required',setup_hash:'h',choices:[]}),begin:vi.fn()};
 host({fetcher,participantClient:client,pendingListRetryMs:[30]});
 fireEvent.click(await screen.findByText('Old row'));
 const back=await screen.findByRole('button',{name:'Back'});
 const before=fetcher.mock.calls.length;
 await sleep(100);
 expect(fetcher).toHaveBeenCalledTimes(before);
 fetcher.mockResolvedValueOnce(tonight());
 fireEvent.click(back);
 expect(await screen.findByText('New row',{},{timeout:2000})).toBeTruthy();
 expect(client.begin).not.toHaveBeenCalled();
});

it('keeps focus and highlight on the committed row when the list swaps in',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback([row('a','Alpha'),row('b','Bravo'),row('c','Charlie')])).mockResolvedValueOnce(tonight([row('x','Extra'),row('a','Alpha'),row('b','Bravo'),row('c','Charlie')]));
 host({fetcher,initialFocusUid:'b',pendingListRetryMs:[30]});
 await waitFor(()=>expect(screen.getByText('Bravo').closest('.menu-item').classList.contains('active')).toBe(true));
 expect(await screen.findByText('Extra',{},{timeout:2000})).toBeTruthy();
 await waitFor(()=>expect(document.querySelectorAll('.menu-item.active')).toHaveLength(1));
 expect(document.querySelector('.menu-item.active').textContent).toBe('Bravo');
});

it('asks nothing while the host error dialog is showing',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(fallback());
 host({fetcher,pendingListRetryMs:[30]});
 fireEvent.click(await screen.findByText('Old row'));
 const close=await screen.findByText('Close player');
 // The return refresh fails: the host shows its error over the menu.
 fetcher.mockRejectedValueOnce(new Error('offline'));
 fireEvent.click(close);
 expect(await screen.findByRole('alert')).toBeTruthy();
 const before=fetcher.mock.calls.length;
 await sleep(150);
 expect(fetcher).toHaveBeenCalledTimes(before);
 fetcher.mockResolvedValueOnce(fallback()).mockResolvedValueOnce(tonight());
 fireEvent.click(screen.getByRole('button',{name:'Retry'}));
 expect(await screen.findByText('New row',{},{timeout:2000})).toBeTruthy();
});
