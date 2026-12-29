// frontend/src/modules/Media/net/ws.js
// The Media App's single touchpoint for the WebSocket service. Every subsystem
// (fleet, peek, cast, external control, broadcast) subscribes and publishes
// through these helpers so topic construction stays aligned with
// shared/contracts/media/topics.mjs and the underlying service is swappable
// in tests.
import { wsService } from "../../../../../frontend/src/services/WebSocketService.js";
import {
  PLAYBACK_STATE_TOPIC,
  DEVICE_STATE_TOPIC,
  DEVICE_ACK_TOPIC,
  HOMELINE_TOPIC,
  CLIENT_CONTROL_TOPIC,
  DEVICE_STATE_REPLAY_COMPLETE,
  parseDeviceTopic,
} from '@shared-contracts/media/topics.mjs';

export const topics = {
  playbackState: PLAYBACK_STATE_TOPIC,
  deviceState: DEVICE_STATE_TOPIC,
  deviceAck: DEVICE_ACK_TOPIC,
  homeline: HOMELINE_TOPIC,
  clientControl: CLIENT_CONTROL_TOPIC,
};

export { parseDeviceTopic };

/** Subscribe to one exact topic string. Returns an unsubscribe function. */
export function subscribeTopic(topic, callback, service = wsService) {
  return service.subscribeTopic(topic, callback);
}

/** Publish a message envelope. The payload must carry its own `topic`. */
export function publish(message, service = wsService) {
  return service.send(message);
}

/** The server has replayed what it knows of the `topics` this client subscribed to: callback receives { topics }. */
export function onReplayComplete(callback, service = wsService) {
  return service.subscribeLocalType(DEVICE_STATE_REPLAY_COMPLETE, callback);
}

/** Connection status changes: callback receives { connected, connecting }. */
export function onStatus(callback, service = wsService) {
  return service.onStatusChange(callback);
}
