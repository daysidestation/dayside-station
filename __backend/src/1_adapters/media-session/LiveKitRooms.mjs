/**
 * Rooms on a self-hosted LiveKit server, over its HTTP API. No SDK is needed on the server.
 * A room exists only between open() and close(), so a leftover credential cannot reopen one.
 * Findings and settings: __docs/reference/sharing/livekit-tutor-prototype.md
 */
import { createHmac } from 'node:crypto';

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

export class LiveKitRooms {
  #key; #secret;
  constructor({ url, publicUrl = url.replace(/^http/, 'ws'), key, secret, fetcher = fetch, now = Date.now }) {
    Object.assign(this, { url, publicUrl, fetcher, now });
    this.#key = key; this.#secret = secret;
  }
  #token(claims, seconds) {
    const at = Math.floor(this.now() / 1000);
    const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss: this.#key, nbf: at - 5, exp: at + seconds, ...claims })}`;
    return `${body}.${createHmac('sha256', this.#secret).update(body).digest('base64url')}`;
  }
  async #call(service, method, video, body) {
    const response = await this.fetcher(`${this.url}/twirp/livekit.${service}/${method}`, { method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.#token({ video }, 30) }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error('media_server_refused'), { code: result.code ?? 'unavailable', status: response.status });
    return result;
  }
  open(room, { people = 2 } = {}) { return this.#call('RoomService', 'CreateRoom', { roomCreate: true }, { name: room, max_participants: people, empty_timeout: 600, departure_timeout: 600 }); }
  close(room) { return this.#call('RoomService', 'DeleteRoom', { roomCreate: true }, { room }); }
  async people(room) { return (await this.#call('RoomService', 'ListParticipants', { roomAdmin: true, room }, { room })).participants ?? []; }
  /**
   * Also refuses every credential this person already holds. That needs token_revocation enabled on the
   * server, and the cutoff named here: without it LiveKit still accepts credentials from the last minute.
   */
  remove(room, identity) {
    return this.#call('RoomService', 'RemoveParticipant', { roomAdmin: true, room }, { room, identity, revoke_token_ts: Math.floor(this.now() / 1000) });
  }
  /** A credential to join one room. LiveKit renews it for a connected person, so ending access needs remove(). */
  credential(room, identity, { seconds = 60, sources = ['camera', 'microphone'] } = {}) {
    return { url: this.publicUrl, token: this.#token({ sub: identity, video: { roomJoin: true, room, canSubscribe: true, canPublish: sources.length > 0,
      canPublishSources: sources, canPublishData: false, canUpdateOwnMetadata: false } }, seconds) };
  }
  /** Needs LiveKit's separate Egress service. `output` is { file } or { rtmp: [urls] }. */
  async record(room, { file = null, rtmp = null, layout = 'speaker' }) {
    return this.#call('Egress', 'StartRoomCompositeEgress', { roomRecord: true }, { room_name: room, layout,
      ...(file && { file_outputs: [{ filepath: file, file_type: 'MP4' }] }), ...(rtmp && { stream_outputs: [{ protocol: 'RTMP', urls: rtmp }] }) });
  }
  recordings(room) { return this.#call('Egress', 'ListEgress', { roomRecord: true }, { room_name: room }).then(result => result.items ?? []); }
  stopRecording(id) { return this.#call('Egress', 'StopEgress', { roomRecord: true }, { egress_id: id }); }
}
