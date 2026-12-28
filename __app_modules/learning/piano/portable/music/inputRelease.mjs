// A recorder session ending means silence, not release. Neither a session
// boundary nor a timer can lift fingers from the keyboard.
export function inputRelease() {
  const held = new Set();
  let observed = false;
  return {
    observe({ data } = {}) {
      const { event, note, control, value, velocity, channel = 0 } = data ?? {};
      if (event === 'note_on' || event === 'note_off') {
        observed = true;
        const id = channel + ':key:' + note;
        if (event === 'note_on' && velocity > 0) held.add(id);
        else held.delete(id);
      }
      if (event === 'control_change' && [64, 66, 67].includes(control)) {
        observed = true;
        const id = channel + ':pedal:' + control;
        if (value >= 64) held.add(id);
        else held.delete(id);
      }
    },
    released: () => observed ? held.size === 0 : null,
  };
}
