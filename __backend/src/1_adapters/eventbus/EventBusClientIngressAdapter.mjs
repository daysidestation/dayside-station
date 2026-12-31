import { IClientIngressPublications } from '#apps/eventbus/ports/IClientIngressPublications.mjs';

/** Translates between WebSocket bus callbacks and semantic client-ingress policy. */
export class EventBusClientIngressAdapter extends IClientIngressPublications {
  #headers = new Map();

  /**
   * @param {object} deps
   * @param {object} deps.eventBus
   * @param {(id: string) => boolean} [deps.isInside] ids that only the station itself hears
   * @param {(headers: object) => { sub: string }|null} [deps.signedIn] who these request headers are signed in as now
   */
  constructor({ eventBus, isInside = () => false, signedIn = () => null, logger = console }) {
    super();
    if (!eventBus) throw new Error('EventBusClientIngressAdapter requires eventBus');
    this.bus = eventBus;
    this.isInside = isInside;
    this.signedIn = signedIn;
    this.logger = logger;
  }

  attach(ingress) {
    this.bus.setClientSubscriptionAuthorizer((clientId, topic) => ingress.canSubscribe(clientId, topic));
    this.bus.setClientMessageAuthorizer((clientId, message) => ingress.authorizeMessage(clientId, message));
    this.bus.onClientConnection((clientId, _metadata, request) => this.#headers.set(clientId, request?.headers ?? {}));
    this.bus.onClientDisconnection((clientId) => {
      this.#headers.delete(clientId);
      ingress.disconnect(clientId);
    });
    this.bus.onClientMessage((clientId, message) => ingress.handle(clientId, message));
    this.bus.onClientMessage((clientId, message) => ingress.relayAllowlisted(clientId, message));
  }

  sendAuthorizationAck(clientId, topic, result) {
    this.bus.sendToClient(clientId, { type: 'homeline-authorize-ack', topic, ...result });
  }
  sendCallReply(clientId, message) { this.bus.sendToClient(clientId, message); }
  publishCall(topic, message) { this.bus.broadcast(topic, message); }
  publishFitness(message) { this.bus.broadcast('fitness', message); }
  publishMidi(message) { this.bus.broadcast('midi', message); }
  publishHomeline(topic, message) { this.bus.broadcast(topic, message); }
  publishDeviceState(deviceId, message) { this.#say(deviceId, `device-state:${deviceId}`, message); }
  publishDeviceAck(deviceId, message) { this.#say(deviceId, `device-ack:${deviceId}`, message); }
  #say(deviceId, topic, message) { this.isInside(deviceId) ? this.bus.publish(topic, message) : this.bus.broadcast(topic, message); }
  publishClientControl(controlClientId, message) { this.bus.broadcast(`client-control:${controlClientId}`, message); }
  publishClientAck(controlClientId, message) {
    const { topic: _ignored, ...payload } = message;
    this.bus.broadcast(`client-ack:${controlClientId}`, payload);
  }
  publishRelay(topic, message) { this.bus.broadcast(topic, message); }
  signedInMember(clientId) {
    const headers = this.#headers.get(clientId);
    try { return (headers && this.signedIn(headers)?.sub) || null; } catch (error) {
      this.logger.warn?.('eventbus.session-unreadable', { clientId, error: error.message });
      return null;
    }
  }
  clientMetadata(clientId) {
    const metadata = this.bus.getClientMeta(clientId);
    return { ip: metadata?.ip, userAgent: metadata?.userAgent, controlClientId: metadata?.clientId };
  }
}

export default EventBusClientIngressAdapter;
