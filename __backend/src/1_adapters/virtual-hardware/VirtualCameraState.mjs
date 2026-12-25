/**
 * What the demo's cameras see, kept in the server's memory. It answers in place
 * of the reading a camera on the network would give (ICameraStateGateway), and
 * tells the program that draws the demo's camera pictures what to put in them.
 */
const KINDS = ['person', 'vehicle', 'animal'];
/** Whoever rings stands at the door for as long as the bell's picture is on the TV. */
export const RINGER_STAYS_MS = 20_000;

export class VirtualCameraState {
  #sees = new Map();
  #ringerGoesAt = new Map();
  #now;

  constructor({ now = Date.now } = {}) { this.#now = now; }

  /** Somebody comes, or with an empty list: everybody is gone, whoever rang included. */
  show(cameraId, sees) {
    this.#sees.set(cameraId, sees);
    if (!sees.length) this.#ringerGoesAt.delete(cameraId);
  }

  ring(cameraId) { this.#ringerGoesAt.set(cameraId, this.#now() + RINGER_STAYS_MS); }

  #inView(cameraId) {
    const rang = (this.#ringerGoesAt.get(cameraId) ?? 0) > this.#now();
    return KINDS.filter((kind) => this.#sees.get(cameraId)?.includes(kind) || (rang && kind === 'person'));
  }

  /** What to ask the drawn camera for along with its picture. */
  pictureOptions(cameraId) {
    const sees = this.#inView(cameraId);
    return sees.length ? { sees: sees.join(',') } : {};
  }

  async getDetectionState(cameraId) {
    const sees = this.#inView(cameraId);
    return { detections: KINDS.map((type) => ({ type, active: sees.includes(type) })), motion: sees.length > 0 };
  }
}
