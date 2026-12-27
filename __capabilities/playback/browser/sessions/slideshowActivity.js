import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { useEffect, useRef } from 'react';
import { compactPlayback } from '@shared-contracts/device-activity/merge.mjs';
import { validate } from '@shared-contracts/device-activity/registry.mjs';
import { playbackContexts } from '@shared-contracts/media/effectiveSession.mjs';
import { createPlayerSessionBridge } from './playerSessionBridge.js';
import { createSessionSource } from './SessionSource.js';
import { getPlayerSessionRegistry } from './playerSessionRegistry.js';

const audio = new Map();
const listeners = new Set();
const changed = () => listeners.forEach(fn=>fn());
export function observeSoundtracks(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// A nested Player has a real queue and clock, but never registers for
// transport. Read its bridge on demand without starting its registry poll.
export function useSoundtrack(ref, owner, hiddenControls, duckGain) {
  const gain = useRef();
  gain.current = duckGain;
  useEffect(()=>{
    if (!owner) return;
    const bridge = createPlayerSessionBridge({getPlayerHandle:()=>ref.current,registry:getPlayerSessionRegistry()});
    const read = deviceId => {
      const id = ref.current?.getPlayerInstanceId?.();
      const el = ref.current?.getMediaElement?.();
      if (!id || !el) return;
      const raw = createSessionSource({...bridge,ownerId:deviceId,sessionId:id}).getSnapshot();
      if (!raw.currentItem || raw.currentItem.hidden || ['idle','ended','error'].includes(raw.state)) return;
      const volume = el.volume;
      const measured = Number.isFinite(volume) && volume >= 0 && volume <= 1;
      return {...raw,hiddenControls,
        ...(typeof el.muted==='boolean' && {muted:el.muted}),
        ...(measured && {volumePercent:Math.round(volume*100)}),
        ...(measured && gain.current != null && raw.config.volume > 0 &&
          Math.abs(volume*100 - raw.config.volume*gain.current)<1 && {ducked:gain.current<1})};
    };
    audio.set(owner,read);
    changed();
    const events = ['playing','pause','ended','volumechange','loadedmetadata'];
    const notify = event => { if (event.target === ref.current?.getMediaElement?.()) changed(); };
    events.forEach(event=>document.addEventListener(event,notify,true));
    return ()=>{
      events.forEach(event=>document.removeEventListener(event,notify,true));
      if (audio.get(owner)===read) audio.delete(owner);
      bridge.stop();
      changed();
    };
  },[owner,ref,hiddenControls]);
}

// The reading command's words that a photo takes. Next and previous are the queue's.
const PHOTO_ACTIONS = ['zoom','fit','pan'];
const card = item => item.titlecard || item.format==='titlecard';
const photo = item => !card(item) && (item.format==='image' || item.mediaType==='image');
const context = (schema,payload) => ({schema,version:1,payload});

/** For the photo on screen, by the player that shows it: how it is shown and what a remote can do to it. */
export function photoContexts(activityId,deviceId,player,foreground) {
  const view = foreground ? player?.getPhotoView?.() : null;
  return view ? [context('view',view),
    context('controlTarget',{deviceId,activityId,actions:[...player.getTransportActions?.() ?? [],...PHOTO_ACTIONS,'move']})] : [];
}

function child(run,raw,role,id) {
  const payload = compactPlayback(raw);
  const contexts = [...playbackContexts(payload),
    context('sharedSession',{activityId:run.id,sessionId:run.id,role}),
    context('outputs',{deviceId:run.deviceId,kind:role==='visual'?'display':'audio'})];
  return {id,parentId:run.id,schema:'media.playback',label:role,primary:false,version:1,payload,contexts};
}

export function slideshowActivity(run,visual,soundtrack) {
  const {items,currentIndex:index} = visual.queue;
  const current = items[index];
  if (!current || current.contentId!==visual.currentItem.contentId || !items.some(item=>photo(item)||card(item))) return [];
  const phase = card(current)?'card':photo(current)?'photo':current.segment?'segment':'video';
  const capturedAt = current.metadata?.capturedAt ?? current.metadata?.localDateTime;
  const currentItem = {...visual.currentItem,queueItemId:current.queueItemId,
    ...(current.thumbnail && {thumbnail:current.thumbnail}),
    ...(typeof capturedAt==='string' && {capturedAt}),
    ...(current.slideshow?.duration>0 && phase!=='segment' && {duration:current.slideshow.duration})};
  // Which photo, and how fast they turn. A card or a clip between two photos keeps the place of the one before it.
  const seen = items.slice(0,index+1).filter(photo).length;
  const seconds = phase==='photo' && currentItem.duration>0 ? currentItem.duration : null;
  const progress = seen > 0 && [{key:'photos',kind:'sequence',unit:'items',direction:'up',noun:'photo',current:seen,
    total:items.filter(photo).length,rate:seconds?1/seconds:0,advancing:Boolean(seconds) && visual.state==='playing',contentId:run.queryId}];
  const show = {id:run.id,schema:'media.slideshow',version:1,label:'Slideshow',primary:false,
    focused:run.foreground,payload:{queryId:run.queryId,title:run.title,runId:run.id,phase,
      ordinal:index+1,count:items.length,photoCount:items.filter(photo).length,
      ...(photo(current) && {photoOrdinal:seen})},...(progress && {progress})};
  const entries = [show,child(run,{...visual,currentItem},'visual',run.visualId)];
  const visualEntry = entries[1];
  const actions = phase === 'card' ? run.actions?.filter(a => a.startsWith('skip')) : run.actions;
  if (run.photo.length) visualEntry.contexts.push(...run.photo);
  else if (actions?.length) visualEntry.contexts.push(context('controlTarget',{
    deviceId:run.deviceId,activityId:visualEntry.id,actions:[...actions,'move'],
  }));
  if (soundtrack) {
    const music = child(run,soundtrack,'soundtrack',soundtrack.sessionId);
    if (validate(music)) {
      entries.push(music);
      // Music behind is an existing feature of the visual session. The
      // hidden query player has no such control and is observation-only.
      if (run.behind) visualEntry.contexts.push(context('controlTarget',{
        deviceId:run.deviceId,activityId:music.id,actions:['music-behind'],
      }));
    }
  }
  return entries;
}

// Queue owners retain the same source object for a committed launch.
// Remember a photo sequence when edits leave just its last picture.
const photoSequences = new WeakSet();

export function observeSlideshow(visualId,raw,foreground,deviceId,player,local=false) {
  const queue = raw.queue;
  const first = queue?.items?.[0];
  if (!first || !queue.items.some(item=>photo(item)||card(item))) return [];
  const source = player?.getQueueSource?.() ?? first.relations?.source;
  const queryId = source?.id || first.containerContentId || first.contentId;
  const title = source?.title || (!source && first.containerTitle) || 'Slideshow';
  const declared = queue.items.some(item => item.slideshow || card(item));
  if (!declared) {
    if (!queue.items.every(photo)) return [];
    if (queue.items.length === 1 && !photoSequences.has(source)) return [];
    if (source?.launchId) photoSequences.add(source);
  }
  const owner = player?.getPlayerInstanceId?.();
  const behind = foreground && !audio.has(owner) && audio.get(local?'local':'screen');
  const read = audio.get(owner) ?? behind;
  const run = {id:visualId+':show:'+(source?.launchId ?? 'mounted'),visualId,deviceId,foreground,queryId,title,
    photo:photoContexts(visualId,deviceId,player,foreground),behind:Boolean(behind),actions:foreground ? player?.getTransportActions?.() : undefined};
  let music;
  try { if (read) music = read(deviceId); } catch { getLogger().warn('activity-soundtrack-unavailable'); }
  const entries = slideshowActivity(run,raw,music);
  return entries.every(validate) ? entries : [];
}
