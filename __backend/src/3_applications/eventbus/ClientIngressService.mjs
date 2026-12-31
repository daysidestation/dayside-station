import { shouldRelayBtTopic, shouldRelayKioskLaunchTopic, shouldRelayFitnessDiagnosticTopic } from './ClientRelayPolicy.mjs';
import { readdressHandoffAck } from '#shared-contracts/media/handoff.mjs';
import { HOMELINE_CALL_TOPIC_PREFIX } from '#shared-contracts/media/topics.mjs';
import {
  controlTargetFromTopic,
  validateClientAck,
  validateClientControlMessage,
} from '#shared-contracts/media/clientControl.mjs';

/** Cross-context policy for messages accepted from connected household clients. */
export class ClientIngressService {
  constructor({
    publications,
    getCallLeaseService = () => null,
    homelineSignaling = null,
    frontendLogIngestion = null,
    getFitnessPresence = () => null,
    // Which ids something said by a page counts for (DeviceScreens); its own, unless its device has more screens.
    heardAs = id => [id],
    // Notes who sent a launch to a screen, and answers with the order's id.
    orderLaunch = null,
    logger = console,
  } = {}) {
    if (!publications) throw new Error('ClientIngressService requires publications');
    Object.assign(this, {
      publications,
      getCallLeaseService,
      homelineSignaling,
      frontendLogIngestion,
      getFitnessPresence,
      heardAs,
      orderLaunch,
      logger,
    });
  }

  canSubscribe(clientId, topic) {
    return !String(topic).startsWith(HOMELINE_CALL_TOPIC_PREFIX)
      || this.getCallLeaseService()?.canSubscribe(clientId, topic) === true;
  }

  authorizeMessage(clientId, message) {
    const result = message?.type !== 'homeline-authorize' && String(message?.topic).startsWith(HOMELINE_CALL_TOPIC_PREFIX)
      ? (this.getCallLeaseService()?.validateSignal(clientId, message) || { ok: false, code: 'LEASES_NOT_READY' })
      : { ok: true, message };
    if (!result.reply) return result;
    this.publications.sendCallReply(clientId, result.reply);
    return result.ok ? { ok: true, handled: true } : { ok: false, code: result.code };
  }

  disconnect(clientId) {
    this.getCallLeaseService()?.disconnect(clientId);
  }

  handle(clientId, message) {
    const targetControlClientId = controlTargetFromTopic(message?.topic);
    if (targetControlClientId) {
      const sourceControlClientId = this.publications.clientMetadata(clientId)?.controlClientId;
      const relay = { ...message, replyToControlClientId: sourceControlClientId };
      if (!sourceControlClientId || !validateClientControlMessage(relay).valid) {
        this.logger.warn?.('eventbus.client-control.invalid', { clientId, targetControlClientId });
        return;
      }
      this.publications.publishClientControl(targetControlClientId, relay);
      return;
    }
    if (message?.topic === 'client-ack') {
      const sourceControlClientId = this.publications.clientMetadata(clientId)?.controlClientId;
      if (sourceControlClientId !== message.clientId || !validateClientAck(message).valid) {
        this.logger.warn?.('eventbus.client-ack.invalid', { clientId });
        return;
      }
      this.publications.publishClientAck(message.replyToControlClientId, message);
      return;
    }
    if (message.type === 'homeline-authorize') {
      const result = this.getCallLeaseService()?.authorize({ ...message, clientId })
        || { ok: false, code: 'LEASES_NOT_READY' };
      this.publications.sendAuthorizationAck(clientId, message.topic, result);
      return;
    }
    if (message.topic?.startsWith(HOMELINE_CALL_TOPIC_PREFIX)) {
      this.publications.publishCall(message.topic, message);
      return;
    }
    if (shouldRelayFitnessDiagnosticTopic(message.topic)) {
      this.publications.publishRelay(message.topic, message);
      this.logger.debug?.('eventbus.fitness.diagnostic', { clientId, topic: message.topic });
      return;
    }
    if (message.source === 'fitness' || message.source === 'fitness-simulator') {
      this.publications.publishFitness(message);
      this.logger.debug?.('eventbus.fitness.broadcast', { source: message.source });
      return;
    }
    if (message.source === 'piano' && message.topic === 'midi') {
      if (!message.type || !message.timestamp) {
        this.logger.warn?.('eventbus.midi.invalid', { clientId });
        return;
      }
      this.publications.publishMidi({
        source: message.source,
        type: message.type,
        timestamp: message.timestamp,
        sessionId: message.sessionId,
        data: message.data,
      });
      return;
    }
    if (message.topic?.startsWith('homeline:')) {
      this.homelineSignaling?.handle(message);
      this.publications.publishHomeline(message.topic, message);
      return;
    }
    if (message.topic === 'device-state' && typeof message.deviceId === 'string' && message.deviceId) {
      for (const deviceId of this.heardAs(message.deviceId)) {
        this.publications.publishDeviceState(deviceId, {
          deviceId,
          snapshot: message.snapshot ?? null,
          reason: message.reason ?? 'change',
          ts: message.ts,
        });
      }
      return;
    }
    if (message.topic === 'device-ack' && typeof message.deviceId === 'string' && message.deviceId) {
      for (const deviceId of this.heardAs(message.deviceId)) this.publications.publishDeviceAck(deviceId, { ...readdressHandoffAck(message, message.deviceId, deviceId), deviceId });
      return;
    }
    if (message.source === 'playback-logger' || message.topic === 'logging') {
      const { ip, userAgent } = this.publications.clientMetadata(clientId) ?? {};
      this.frontendLogIngestion?.ingest(message, { ip, userAgent }, {
        onEvent: (normalized) => this.getFitnessPresence()?.observe(normalized),
      });
    }
  }

  /** The launch with the server's own order, or none: whatever order the page wrote is dropped. */
  #ordered(clientId, { order: _claimed, ...launch }) {
    const { deviceId, contentId } = launch;
    if (!this.orderLaunch || typeof deviceId !== 'string' || typeof contentId !== 'string') return launch;
    const senderId = this.publications.signedInMember(clientId);
    return senderId ? { ...launch, order: this.orderLaunch({ deviceId, contentId, senderId }) } : launch;
  }

  relayAllowlisted(clientId, message) {
    if (message && shouldRelayBtTopic(message.topic)) {
      this.publications.publishRelay(message.topic, message);
      this.logger.debug?.('eventbus.bt.relay', { clientId, topic: message.topic });
    }
    if (message && shouldRelayKioskLaunchTopic(message.topic)) {
      this.publications.publishRelay(message.topic, message.topic === 'kiosk.launch' ? this.#ordered(clientId, message) : message);
      this.logger.debug?.('eventbus.kiosk.relay', { clientId, topic: message.topic, deviceId: message.deviceId });
    }
  }
}

export default ClientIngressService;
