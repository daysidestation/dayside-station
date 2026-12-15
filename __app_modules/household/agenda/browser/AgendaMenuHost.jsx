import React, {useCallback, useEffect, useRef, useState} from 'react';
import MenuStack from '../../../media/media/browser/menu.mjs';
import {createAgendaMenuController} from './agendaMenuController.js';
import {TVActionDialog} from '../../../../frontend/src/composition/participants/TVActionDialog.jsx';
import {getLogger} from '../../../../frontend/src/lib/logging/Logger.js';

const defaultFetch = (...args) => fetch(...args);
/**
 * While the server says the current list is still being written (`pendingList`,
 * served with a fallback list), the screen asks again after these waits, the
 * last repeating: the job usually writes it within seconds.
 */
const PENDING_LIST_RETRY_MS = Object.freeze([5000, 15000, 30000]);

/** Fetches a protocol-capable Agenda menu and pins its selected dated address. */
export function AgendaMenuHost({contentId, initialFocusUid, fetcher=defaultFetch, playerRef, onClose, participantClient, participantRegistry, pendingListRetryMs=PENDING_LIST_RETRY_MS}) {
  const [state,setState] = useState({phase:'loading',version:0});
  const [retryTick,setRetryTick] = useState(0);
  const root = useRef(null);
  const controller = useRef(null);
  const generation = useRef(0);
  const activity = useRef(false);
  const retries = useRef(0);
  const load = useCallback(async ({surfaceError = true} = {}) => {
    const request=++generation.current;
    try {
      const data=await controller.current.refresh();
      if(generation.current!==request) return null;
      if(!root.current) root.current=data;
      setState(s=>({phase:'ready',version:s.version+1,error:null}));return data;
    } catch(error) {
      if(generation.current!==request || error.code==='stale_menu_request') return null;
      if(!surfaceError) throw error;
      setState(s=>({...s,phase:root.current?'ready':'error',error:error.message}));return null;
    }
  },[]);
  /**
   * Asks for the address this host was opened with again (the fallback pinned
   * its own dated list) and shows the answer in place once it is no longer
   * pending. A failure keeps the fallback on screen; the next retry asks again.
   */
  const reloadCurrent = useCallback(async () => {
    const current=controller.current;
    let menu;
    try {menu=await current.reloadPending();} catch(error) {getLogger().warn('agenda-menu.pending_retry_failed',{code:error.code});return;}
    if (!menu || controller.current!==current || activity.current) return;
    getLogger().info('agenda-menu.pending_list_arrived',{retries:retries.current});
    setState(s=>({phase:'ready',version:s.version+1,error:null}));
  },[]);
  const activityStart = useCallback(menu => {activity.current=true;generation.current++;controller.current.activityStart(menu);setState(s=>s.error?{...s,error:null}:s);},[]);
  const activityReturn = useCallback(() => {
    activity.current=false;
    if (root.current?.pendingList) return reloadCurrent().finally(()=>setRetryTick(t=>t+1));
    return load();
  },[load,reloadCurrent]);
  useEffect(()=>{
    if (state.phase!=='ready' || !root.current?.pendingList || !pendingListRetryMs.length) {retries.current=0;return undefined;}
    const delay=pendingListRetryMs[Math.min(retries.current,pendingListRetryMs.length-1)];
    const timer=setTimeout(async()=>{
      retries.current+=1;
      if (!activity.current) await reloadCurrent();
      setRetryTick(t=>t+1);
    },delay);
    return ()=>clearTimeout(timer);
  },[state,retryTick,pendingListRetryMs,reloadCurrent]);
  const refreshParticipant = useCallback(async (uid,action) => {const data=await load({surfaceError:false});const row=data?.items?.find(item=>item.uid===uid);return !row?.disabled ? row?.participantLaunches?.[action] || null : null;},[load]);
  const returnTarget = useCallback(target=>controller.current.returnTarget(target),[]);
  const dismissError = useCallback(()=>{generation.current++;controller.current.cancel();if(root.current)setState(s=>({...s,error:null}));else onClose?.();},[onClose]);
  const navigate = useCallback(id=>controller.current.navigate(id),[]);
  useEffect(()=>{controller.current=createAgendaMenuController(contentId,{fetcher});root.current=null;activity.current=false;retries.current=0;setState(s=>({...s,phase:'loading'}));load();return()=>{generation.current++;controller.current?.cancel();};},[contentId,fetcher,load]);
  if (state.phase==='loading') return <p>Loading menu…</p>;
  const error = state.error && <TVActionDialog role="alert" label="Menu error" focusKey={state.error} onBack={dismissError}><p>{state.error}</p><button onClick={() => load()}>Retry</button><button onClick={dismissError}>Back</button></TVActionDialog>;
  if (!root.current) return error;
  return <><div style={state.error ? {display:'none'} : undefined}><MenuStack initialFocusUid={initialFocusUid} rootMenu={root.current} refreshToken={state.version} playerRef={playerRef} onActivityReturn={activityReturn} onHostErrorBack={state.error ? dismissError : null} onActivityStart={activityStart} onReturnTarget={returnTarget} getReturnMenuId={() => controller.current.returnMenuId()} loadContentMenu={navigate} onNavigationCancel={() => { generation.current += 1; controller.current.cancel(); }} refreshParticipant={refreshParticipant} participantClient={participantClient} participantRegistry={participantRegistry}/></div>{error}</>;
}
export default AgendaMenuHost;
