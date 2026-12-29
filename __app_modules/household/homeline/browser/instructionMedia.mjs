import { useLayoutEffect, useRef, useState } from 'react';
import { useConversationPeer } from './call/useCallController.js';
import { useDisplayPicker } from './screen/useScreenShare.js';

const slots = ['voice', 'camera', 'screen'];
const initial = { phase: 'offline', voice: false, camera: false, screen: false, tracks: [], pending: {}, remote: {} };
const release = stream => stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });

// One signed lesson endpoint. Stopping an individual source never closes
// the call or changes a presentation, and no inbound frame starts capture.
export function useInstructionMedia({ session: { open, token, subscribe }, grants, target, canShare = true }) {
  const { control, connection } = useConversationPeer();
  const pickDisplay = useDisplayPicker();
  const [state, update] = useState(initial);
  const actions = useRef();
  const display = useRef(target);
  const screenAllowed = useRef(canShare);
  useLayoutEffect(() => {
    display.current = target;
    screenAllowed.current = canShare;
    if (target !== 'overlay') actions.current?.stop('camera');
    if (target !== 'overlay' || !canShare) actions.current?.stop('screen');
  }, [target, canShare]);
  useLayoutEffect(() => {
    if (!grants || !token) return;
    let socket, role, call, closed = false, heartbeat, timer;
    const captures = new Map();
    const send = frame => {
      if (!closed && socket.readyState === 1) socket.send(JSON.stringify(frame));
    };
    function reset(message) {
      clearTimeout(timer);
      call = null;
      captures.forEach(item => release(item.stream));
      captures.clear();
      control.reset();
      update({ ...initial, phase: closed ? 'offline' : 'ready', role, message });
    }
    function close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      reset('Call unavailable. Reopen the lesson to check access.');
      socket?.close();
    }
    function leave(reason = 'leave') {
      if (!call) return;
      send({ type: reason, callId: call.id });
      reset(reason === 'decline' ? 'Call declined.' : 'Call ended.');
    }
    function reflect(problem) {
      const flags = {}, pending = {}, tracks = [];
      for (const slot of slots) {
        const item = captures.get(slot);
        flags[slot] = Boolean(item?.live);
        if (item && !item.live) pending[slot] = true;
        if (item?.live) tracks.push(item.track);
      }
      update(previous => ({ ...previous, ...flags, pending, tracks, message: problem }));
      if (call && control.connected()) send({ type: 'tracks', callId: call.id, ...flags });
    }
    function stop(slot, problem) {
      const item = captures.get(slot);
      if (!item) return;
      captures.delete(slot);
      release(item.stream);
      if (item.track) item.sender.replaceTrack(null).catch(() => {});
      reflect(problem);
    }
    async function capture(slot) {
      if (captures.has(slot)) return stop(slot);
      if (!call?.signal || !control.connected() || closed || socket.readyState !== 1) return;
      if (!['sendonly', 'sendrecv'].includes(call.directions[slots.indexOf(slot)])) return;
      if (slot !== 'voice' && (display.current !== 'overlay' || !call.overlay)) return;
      if (slot === 'screen' && !screenAllowed.current) return;
      const sender = control.channel(slots.indexOf(slot))?.sender;
      if (!sender) return;
      const request = { sender };
      captures.set(slot, request);
      const current = () => captures.get(slot) === request && !closed && socket.readyState === 1 && control.connected();
      reflect();
      try {
        const stream = slot === 'screen' ? await pickDisplay(current)
          : await navigator.mediaDevices.getUserMedia({ audio: slot === 'voice', video: slot === 'camera' });
        if (!current()) return release(stream);
        request.stream = stream;
        const [track] = stream.getTracks();
        if (!track || track.readyState === 'ended') throw new Error('Source ended');
        request.track = track;
        track.onended = () => { if (current()) stop(slot); };
        await sender.replaceTrack(track);
        if (!current()) return release(stream);
        request.live = true;
        reflect();
      } catch {
        if (current()) stop(slot, slot === 'screen' ? 'Screen sharing canceled. Call continues.' : 'Device unavailable. Call continues.');
      }
    }
    function incoming(frame) {
      if (closed) return;
      const { type, callId } = frame;
      if (type === 'pong') { lastReply = Date.now(); return; }
      if (type === 'ready') {
        role = frame.role;
        return update({ ...initial, phase: 'ready', role });
      }
      if (type === 'unavailable') return reset('Ask the learner to open this assignment on one screen.');
      if (type === 'incoming' || type === 'ringing') {
        call = { id: callId };
        return update({ ...initial, role, phase: type, name: frame.name });
      }
      const active = call;
      if (!active || active.id !== callId) return;
      if (type === 'ended') return reset(frame.reason === 'decline' ? 'Call declined.' : 'Call ended.');
      if (type === 'tracks') {
        const remote = {};
        slots.forEach((slot, index) => {
          if (frame[slot] && ['recvonly', 'sendrecv'].includes(active.directions[index])) {
            remote[slot] = control.channel(index)?.receiver.track;
          }
        });
        return update(previous => ({ ...previous, remote }));
      }
      if (type === 'accepted') {
        active.overlay = frame.overlay === true && display.current === 'overlay';
        active.directions = frame.directions;
        const sends = index => ['sendonly', 'sendrecv'].includes(active.directions[index]);
        active.signal = control.start(signal => {
          if (active === call) send({ ...signal, callId });
        }, active.directions);
        timer = setTimeout(() => { if (call === active && !control.connected()) leave(); }, 20000);
        update(previous => ({ ...previous, overlay: active.overlay, video: sends(1), microphone: sends(0),
          voiceOnly: active.directions.length === 1, phase: 'connecting' }));
        if (role !== 'instructor') return;
      }
      if (active.signal) return active.signal(frame).catch(() => { if (call === active) leave(); });
    }

    actions.current = {
      invite: () => { if (role === 'instructor' && !call) send({ type: 'invite' }); },
      accept: () => { if (role === 'participant' && call) send({ type: 'accept', callId: call.id }); },
      leave, capture, stop, close,
    };
    let lastReply = Date.now();
    try {
      socket = open();
      socket.onopen = () => send({ type: 'join', token, overlay: display.current === 'overlay' });
      socket.onmessage = event => {
        try { return incoming(JSON.parse(event.data)); } catch { close(); }
      };
      socket.onclose = socket.onerror = close;
      heartbeat = setInterval(() => {
        if (Date.now() - lastReply >= 7000) return close();
        send({ type: 'ping' });
      }, 2000);
    } catch { close(); }
    const unsubscribe = subscribe?.(close);
    window.addEventListener('pagehide', close);
    return () => {
      unsubscribe?.();
      window.removeEventListener('pagehide', close);
      close();
      actions.current = null;
    };
  }, [open, token, subscribe, grants, control, pickDisplay]);

  useLayoutEffect(() => {
    if (['disconnected', 'failed', 'closed'].includes(connection)) actions.current?.leave();
    if (connection === 'connected') update(previous => previous.phase === 'connecting'
      ? { ...previous, phase: 'connected' } : previous);
  }, [connection]);

  return {
    state: { ...state, overlay: state.overlay && target === 'overlay' }, invite: () => actions.current?.invite(), accept: () => actions.current?.accept(),
    decline: () => actions.current?.leave('decline'), leave: () => actions.current?.leave(),
    voice: () => actions.current?.capture('voice'), camera: () => actions.current?.capture('camera'),
    share: () => actions.current?.capture('screen'), stopShare: () => actions.current?.stop('screen'),
  };
}
