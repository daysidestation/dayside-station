/**
 * What the demo's cameras see, kept in the server's memory. It answers in place
 * of the reading a camera on the network would give (ICameraStateGateway).
 */
const KINDS = ['person', 'vehicle', 'animal'];

export class VirtualCameraState {
  #sees = new Map();

  show(cameraId, sees) { this.#sees.set(cameraId, sees); }

  async getDetectionState(cameraId) {
    const sees = this.#sees.get(cameraId) ?? [];
    return { detections: KINDS.map((type) => ({ type, active: sees.includes(type) })), motion: sees.length > 0 };
  }
}
