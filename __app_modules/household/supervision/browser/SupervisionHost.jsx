import { isPublicDisplay } from '@/modules/Station/isPublicDisplay.js';
import { mountId, useDeviceActivity, useActivityPublisher } from '../../../../__capabilities/screen-host/browser/publishers.mjs';
import React,{useState,useEffect} from 'react';
import './Supervision.scss';
import {useSupervisionAccess} from './useSupervisionAccess.js';
import {useApprovalRequest} from './useApprovalRequest.js';
import {ApprovalRequestShell} from './ApprovalRequestShell.jsx';
import {SupervisionBoundary} from './SupervisionBoundary.jsx';
import {ActivityScopeProvider} from './ActivityScope.jsx';
import {SupervisionControls} from './SupervisionControls.jsx';
import {DaysideAPI} from '@/lib/api.mjs';
import {suspendActivities} from './activityLifecycle.js';
import {BootSurface} from '@/lib/ui/BootSurface.jsx';
function useSupervisionActivity(access, approval, requestOnly) {
  // Blocked children may have unmounted their route publisher.
  const enabled = access.enabled === true && access.deviceId;
  useActivityPublisher(enabled && !access.allowed ? access.deviceId : null);
  const id = React.useMemo(mountId, [enabled]);
  const state = access.allowed ? 'allowed' : requestOnly && approval.status === 'pending'
    ? 'approval-pending' : access.reason === 'checking' ? 'checking' : 'blocked';
  const focused = state === 'blocked' || state === 'approval-pending';
  const transitionedAt = React.useMemo(() => Date.now(), [id, state]);
  // The grant is the budget. Neither the access lease nor the approval request is content time.
  const expiry = approval.session?.expiresAt;
  function sample(now) {
    const remaining = Number.isFinite(expiry) ? Math.max(0, Math.ceil((expiry - now) / 1000)) : null;
    const advancing = remaining > 0;
    return {
      id, schema: 'supervision.session', focused,
      payload: { state, ...(remaining !== null && { remainingSeconds: remaining }) },
      contexts: [
        { schema: 'lifecycle', version: 1, payload: { phase: state, state: access.allowed ? 'active' : 'waiting', transitionedAt } },
        { schema: 'completion', version: 1, payload: { kind: remaining === null ? 'indefinite' : 'budget' } },
        ...(focused ? [{ schema: 'attention', version: 1, payload: { activityId: id, reason: state } }] : []),
      ],
      progress: remaining === null ? [] : [{ key: 'allowance', kind: 'allowance', unit: 'seconds',
        direction: 'down', current: remaining, advancing, rate: advancing ? 1 : 0, sampledAt: now }],
    };
  }
  useDeviceActivity(enabled ? { ...sample(Date.now()), sample } : null);
}

/** What the boot surface says while access is not open. A plain check says nothing: the surface alone. */
export function checkingStatus(reason){
  if(reason==='checking' || reason==='parent-controls' || reason==null)return null;
  if(reason==='connection')return 'Can’t reach the server. Retrying…';
  if(reason==='KIOSK_AUTHENTICATION_REQUIRED')return null;
  return 'Waiting for access…';
}
/** Admin controls are drawn only once bootstrap says supervision is on: an unanswered or failed
 * bootstrap (every page load, a network fault) must not flash an adult control on a kiosk. */
export function SupervisionHost({children,activityId='kiosk:menu',routePath=null,api=DaysideAPI,subscribe,onResume,homeHref='/',bootTone='app'}){
  const [parentOpen,setParentOpen]=useState(false),[learnerId,setLearnerId]=useState(''),[catalog,setCatalog]=useState(null);
  const canonicalReady=!routePath || catalog?.path===routePath;
  const canonicalActivity=routePath?(canonicalReady?catalog.currentActivityId:null):activityId;
  // The authenticated device comes from bootstrap, never the route or identity picker.
  const [deviceId,setDeviceId]=useState(null);
  const context={deviceId,learnerId,activityId:canonicalActivity??'kiosk:unlisted'};
  const approval=useApprovalRequest({context,api});
  const access=useSupervisionAccess({activityId:context.activityId,learnerId,...(canonicalReady && approval.session?{requestId:approval.session.requestId,sessionId:approval.session.sessionId}:{}),api,subscribe});
  useEffect(()=>{if(access.deviceId && deviceId!==access.deviceId)setDeviceId(access.deviceId);},[access.deviceId,deviceId]);
  useEffect(()=>{
    if(!routePath || access.enabled!==true || !access.deviceId)return;let disposed=false;
    void api(`api/v1/supervision/catalog?${new URLSearchParams({path:routePath})}`).then(result=>{if(!disposed)setCatalog({...result,path:routePath});}).catch(()=>{if(!disposed)setCatalog({path:routePath,activities:[],learners:[],currentActivityId:null});});
    return()=>{disposed=true;};
  },[routePath,access.enabled,access.deviceId,api]);
  const untrusted=access.reason==='KIOSK_AUTHENTICATION_REQUIRED';
  const effective=untrusted?access:parentOpen?{...access,allowed:false,reason:'parent-controls'}:access.enabled!==false && !canonicalReady?{...access,allowed:false,reason:access.reason==='connection'?'connection':'checking'}:access;
  useEffect(()=>{
    if(access.enabled!==true || !Number.isSafeInteger(access.commandRevision))return;
    void api('api/v1/supervision/consumer-ack',{protocol:2,blocked:!effective.allowed,commandRevision:access.commandRevision},'POST').catch(()=>{});
  },[api,access.enabled,effective.allowed,access.commandRevision,access.checkedAt]);
  const requestOnly=canonicalReady && !parentOpen && access.reason==='SUPERVISION_APPROVAL_REQUIRED';
  useSupervisionActivity(effective, approval, requestOnly);
  return <SupervisionBoundary key={approval.session?.sessionId??'ordinary'} access={effective} suspendActivity={suspendActivities}
    renderChecking={reason=><BootSurface tone={bootTone} label="Checking access" status={checkingStatus(reason)}/>}
    onResume={onResume??(()=>window.location.replace(homeHref))}
    blockedContent={requestOnly?<ApprovalRequestShell context={context} activities={catalog?.activities??[]} learners={catalog?.learners??[]} approval={approval} onLearnerChange={setLearnerId} onActivityChange={id=>{const selected=catalog?.activities?.find(activity=>activity.id===id);if(selected?.path)window.location.assign(selected.path);}}/>:null}
    parentControls={!isPublicDisplay() && !untrusted && access.enabled===true?<SupervisionControls devices={access.devices??[]} api={api} onOpenChange={setParentOpen} onChanged={()=>access.refresh({invalidate:true})}/>:null}>
    <ActivityScopeProvider value={{restricted:!!approval.session,activityId:context.activityId,learnerId,onMismatch:approval.endSession}}>{children}</ActivityScopeProvider>
  </SupervisionBoundary>;
}
