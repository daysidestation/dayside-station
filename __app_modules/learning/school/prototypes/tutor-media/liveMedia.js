/** The one browser file that knows LiveKit. Components get plain tracks and a state. */
let sdk = null;
const load = () => (sdk ??= import(/* @vite-ignore */ '/livekit-client.js'));

export async function joinMedia({ url, token }, { relayOnly = false, onChange }) {
  const { Room, RoomEvent, Track } = await load();
  const room = new Room({ adaptiveStream: false, dynacast: false });
  const tracks = () => [room.localParticipant, ...room.remoteParticipants.values()].flatMap(person => [...person.trackPublications.values()]
    .filter(publication => publication.track).map(publication => ({ id: publication.trackSid, person: person.identity, own: person === room.localParticipant,
      kind: publication.source === Track.Source.Camera ? 'camera' : 'microphone', muted: publication.isMuted,
      attach: element => { const { track } = publication; track.attach(element); return () => track.detach(element); } })));
  const report = () => onChange({ state: room.state, tracks: tracks() });
  for (const event of [RoomEvent.ConnectionStateChanged, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ParticipantDisconnected, RoomEvent.Disconnected]) room.on(event, report);
  await room.connect(url, token, { maxRetries: 0, rtcConfig: relayOnly ? { iceTransportPolicy: 'relay' } : {} });
  report();
  return {
    camera: on => room.localParticipant.setCameraEnabled(on), microphone: on => room.localParticipant.setMicrophoneEnabled(on),
    leave: () => room.disconnect(),
    /** The route in use, for the prototype's checks. */
    async route() {
      const found = [];
      for (const transport of [room.engine.pcManager?.publisher, room.engine.pcManager?.subscriber]) {
        const stats = [...(await transport?.getStats?.() ?? new Map()).values()];
        for (const pair of stats.filter(row => row.type === 'candidate-pair' && row.state === 'succeeded' && row.nominated)) {
          const local = stats.find(row => row.id === pair.localCandidateId);
          found.push({ kind: local?.candidateType, protocol: local?.relayProtocol ?? local?.protocol, sent: pair.bytesSent, received: pair.bytesReceived, rate: pair.availableOutgoingBitrate });
        }
      }
      return found;
    },
  };
}
