import { HOMELINE_CALL_TOPIC } from '#shared/contracts/media/topics.mjs';
import { acceptSignal, signalingState, CALL_MESSAGE_MAX } from '../../portable/signaling.mjs';
import { changeStage } from '../../portable/stageLedger.mjs';

const session = ({ callId, attemptId, topic }, { peerId, credential }) => ({
  kind: 'ok', body: { callId, attemptId, topic, peerId, credential },
});

/** A second signaling connection. Only the parent owns a device or a deadline. */
export class AttachedShares {
  #issuer; #notify; #logger;
  #byTopic = new Map();
  #byParent = new Map();

  constructor({ identityIssuer, notify, logger }) {
    this.#issuer = identityIssuer;
    this.#notify = notify;
    this.#logger = logger;
  }

  attach(parent) {
    const before = this.#byParent.get(parent.callId);
    if (before && parent.stage?.item?.opening === before.callId) return { kind: 'share_open' };
    // One that never reached the stage has nothing to stop it with. Its page may not have heard that it began.
    if (before) this.close(parent, before.callId);
    const callId = this.#issuer.newCallId();
    const share = {
      parent, callId, attemptId: parent.attemptId, topic: HOMELINE_CALL_TOPIC(callId), ...signalingState(),
      ends: new Map([
        ['phone', { peerId: parent.phonePeerId, credential: this.#issuer.newCredential() }],
        ['tv', { peerId: this.#issuer.newTvPeerId(), credential: this.#issuer.newCredential() }],
      ]),
    };
    this.#byTopic.set(share.topic, share);
    this.#byParent.set(parent.callId, share);
    return session(share, share.ends.get('phone'));
  }

  join(parent, shareId) {
    const share = this.#byParent.get(parent.callId);
    if (!share || share.callId !== shareId) return { kind: 'not_found' };
    return session(share, share.ends.get('tv'));
  }

  has(topic) { return this.#byTopic.has(topic); }

  authorize({ clientId, topic, credential, role, peerId }) {
    const share = this.#byTopic.get(topic);
    const end = share.ends.get(role);
    if (!clientId || !end || end.credential !== credential || end.peerId !== peerId) return { ok: false, code: 'INVALID_CREDENTIAL' };
    if (end.clientId && end.clientId !== clientId) return { ok: false, code: 'CREDENTIAL_IN_USE' };
    end.clientId = clientId;
    for (const key of share.sequence.keys()) if (key.startsWith(role + ':')) share.sequence.delete(key);
    return { ok: true, callId: share.callId, role, peerId };
  }

  canSubscribe(clientId, topic) {
    if (!clientId) return false;
    const { ends } = this.#byTopic.get(topic);
    return ends.get('phone').clientId === clientId || ends.get('tv').clientId === clientId;
  }

  disconnect(clientId) {
    for (const share of this.#byTopic.values()) {
      for (const end of share.ends.values()) if (end.clientId === clientId) delete end.clientId;
    }
  }

  signal(clientId, message) {
    const share = this.#byTopic.get(message.topic);
    const end = share.ends.get(message.role);
    const reject = code => {
      this.#logger.info?.('homeline.share.rejected', { callId: share.parent.callId, shareId: share.callId, reason: code });
      return { ok: false, code };
    };
    if (!clientId || !end || end.clientId !== clientId || end.peerId !== message.peerId
      || share.callId !== message.callId || share.attemptId !== message.attemptId) return reject('UNAUTHORIZED_SIGNAL');
    if (JSON.stringify(message).length > CALL_MESSAGE_MAX) return reject('MESSAGE_TOO_LARGE');
    const error = acceptSignal(share, message);
    if (error) return reject(error);
    if (message.type === 'hangup') this.close(share.parent, share.callId);
    return { ok: true };
  }

  close(parent, shareId) {
    const share = this.#byParent.get(parent.callId);
    if (!share || (shareId !== undefined && shareId !== share.callId)) return;
    const { callId, topic, attemptId } = share;
    // Delivery checks subscription credentials. Announce before revoking.
    this.#publish({ callId, topic, attemptId, type: 'hangup', payload: { reason: 'share_ended' } });
    this.#byTopic.delete(topic);
    this.#byParent.delete(parent.callId);
    // A picked share uses its connection id as both item id and opening.
    // Retire it even if the page closed before its stage.open arrived.
    parent.openings.add(callId);
    const item = parent.stage?.item;
    if (item?.opening !== callId || item.id !== callId) return;
    parent.stage = changeStage(parent.stage, 'caller', { do: 'close', opening: callId }).stage;
    this.#publish({ callId: parent.callId, topic: parent.topic, attemptId, type: 'stage.now', payload: parent.stage });
  }

  #publish(message) {
    try { this.#notify?.(message); }
    catch { this.#logger.warn?.('homeline.share.notify-failed', { callId: message.callId, type: message.type }); }
  }
}
