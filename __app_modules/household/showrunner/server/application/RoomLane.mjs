import { CommandQueue, superseded } from '../../../../../__capabilities/presentation/server/public.mjs';
import { failed } from './outcomes.mjs';

const busy = () => failed('TARGET_BUSY', 'This screen is in use.');
const show = { actor: 'show', current: () => true, authorized: async () => true };

/** The show holds the surface through changes of scene, resting looks and
 * operator disconnects. Each tap keeps its own phone's authority. */
export class RoomLane {
  #presentation; #owner; #display; #handle; #room; #held = false;

  constructor({ clock, presentation, owner, room }) {
    this.#presentation = presentation;
    this.#owner = owner;
    this.#room = room;
    if (!room) this.#display = new CommandQueue(clock);
  }

  get room() { return this.#room; }
  get busy() { return Boolean(this.#display?.busy); }
  get entries() { return this.#display?.entries ?? []; }
  get owned() { return this.#presentation.owns(this.#handle); }
  get available() { return this.#presentation.available(this.#room.device, this.#handle); }

  restore() { this.#held = this.#claim(this.#room); }

  #claim(room) {
    if (!room) return true;
    if (this.#presentation.resolve(room.alias) !== room.device) return false;
    if (this.owned) return this.#room.kind === room.kind;
    this.#held = false;
    this.#room = room;
    this.#handle = this.#presentation.acquire({ ...show, owner: this.#owner },
      { ...room, device: room.alias }, room.id);
    this.#display = this.#presentation.queue(this.#handle);
    return Boolean(this.#display);
  }

  release(options) {
    if (!this.#room) this.#display.cancelAll();
    else this.#presentation.release(this.#handle, options);
  }

  cancelIf(matches) { this.#display?.cancelIf(entry => matches(entry.key)); }

  async submit({ task, guard = show, control = false, key, ...options }, room) {
    if (!guard.current()) return superseded();
    if (!this.#claim(room)) return busy();
    const handle = this.#handle;
    const queue = control ? this.#presentation.queue(handle, true) : this.#display;
    const current = () => guard.current() && (!room || (this.#presentation.owns(handle)
      && this.#presentation.resolve(room.alias) === room.device));
    try {
      const result = await queue.submit({
        ...options, key, join: !control, replace: control ? (key === 'volume' ? 'volume' : null) : 'display',
        task: async pending => {
          const signal = {
            get cancelled() { return pending.cancelled || !current(); },
            set cancelled(value) { pending.cancelled = value; },
            authorized: guard.authorized,
          };
          if (!await guard.authorized() || signal.cancelled) return superseded();
          const result = await task(signal);
          return signal.cancelled ? superseded() : result;
        },
      });
      if (!control && this.#handle === handle && (result.ok || result.late)) this.#held = true;
      return result;
    } finally {
      // A failed or rejected first tap must not reserve the screen.
      if (room && this.#handle === handle && !this.#held && this.owned && !this.busy
          && !this.#presentation.queue(handle, true)?.busy) this.release({ leave: false });
    }
  }
}
