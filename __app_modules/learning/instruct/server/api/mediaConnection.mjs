// Only fixed signaling shapes may cross the private channel. There is no
// forwarding address, application data channel or public subscription.
function signal(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const { type, callId, sdp, token, overlay, voice, camera, screen, candidate, sdpMid, sdpMLineIndex } = message;
  const count = Object.keys(message).length;
  if (type === 'join' && count === 3 && typeof token === 'string' && typeof overlay === 'boolean') return { type, token, overlay };
  if (['invite', 'ping'].includes(type) && count === 1) return { type };
  if (typeof callId !== 'string') return null;
  if (['accept', 'decline', 'leave'].includes(type) && count === 2) return { type, callId };
  if (type === 'tracks' && count === 5 && [voice, camera, screen].every(value => typeof value === 'boolean')) {
    return { type, callId, voice, camera, screen };
  }
  if (type === 'ice' && count === 5 && typeof candidate === 'string' && candidate.length <= 1024
      && /^candidate:[^\r\n]+ typ host( |$)/.test(candidate)
      && ['0', '1', '2'].includes(sdpMid) && Number(sdpMid) === sdpMLineIndex) {
    return { type, callId, candidate, sdpMid, sdpMLineIndex };
  }
  if (['offer', 'answer'].includes(type) && count === 3 && typeof sdp === 'string' && sdp.startsWith('v=0\r\n')
      && !/^a=candidate:(?!.* typ host(?: |$))/m.test(sdp)) return { type, callId, sdp };
  return null;
}

// A sender may negotiate exactly the admitted source slots. Check SDP
// itself, even if a modified browser never reports a tracks frame.
function matchesChannels(sdp, directions) {
  if (!directions || /[\r](?!\n)|(?<!\r)\n/.test(sdp)) return false;
  const [header, ...sections] = sdp.split(/^m=/m);
  const mode = /^a=(sendrecv|sendonly|recvonly|inactive)$/gm;
  if (sections.length !== directions.length || header.match(mode)) return false;
  return sections.every((section, index) => {
    const declared = section.match(mode) ?? [];
    return section.startsWith(index === 0 ? 'audio ' : 'video ') && declared.length <= 1
      && (declared[0] ?? 'a=sendrecv') === 'a=' + directions[index];
  });
}

export function mediaConnection(calls) {
  return context => {
    const endpoint = { ...context };
    let pending = Promise.resolve(), closed = false, queued = 0;
    const refuse = () => { closed = true; calls.reject(endpoint); };
    async function handle(message) {
      if (closed || !endpoint.current()) return;
      const { type, token, overlay } = message;
      if (!endpoint.ticket) return type === 'join' ? calls.join(endpoint, token, overlay) : refuse();
      if (type === 'ping') {
        if (!await calls.current(endpoint) || (endpoint.call && ![endpoint.call.instructor, endpoint.call.participant]
          .every(item => calls.bound(item)))) return refuse();
        calls.heartbeat(endpoint);
        return endpoint.send({ type: 'pong' });
      }
      if (type === 'invite') return calls.invite(endpoint);
      if (message.sdp && !matchesChannels(message.sdp, endpoint.directions)) return refuse();
      if (type === 'ice' && !(message.sdpMLineIndex < endpoint.directions?.length)) return refuse();
      return calls.exchange(endpoint, message);
    }
    return {
      receive(input) {
        const message = signal(input);
        if (!message || queued >= 32) return refuse();
        if (message.type === 'leave' || message.type === 'decline') return handle(message).catch(refuse);
        queued++;
        pending = pending.then(() => handle(message)).catch(refuse).finally(() => { queued--; });
        return pending;
      },
      close() { closed = true; calls.close(endpoint); },
    };
  };
}
