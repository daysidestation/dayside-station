// browse/rowHold.js
// Touch has no hover, and a listing's rows carry no ⋮ there (a mark on every
// row read as a column of buttons). Pressing and holding a row opens its menu
// instead: the same menu, from the same trigger, which stays in the page for
// a screen reader. A tap still opens the item.
const HOLD_MS = 500;
const SLOP_PX = 10;

const touchOnly = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)')?.matches;

/**
 * Props for a row element. `state` is one object shared by a list's rows (only
 * one finger holds at a time); `open(rowElement)` opens that row's menu.
 */
export function rowHoldProps(state, open) {
  const clear = () => { if (state.timer) { clearTimeout(state.timer); state.timer = 0; } };
  // `open` clicks the row's own trigger: that click passes before the hold is marked.
  const fire = (row) => { clear(); open(row); state.fired = true; };
  return {
    onPointerDown: (event) => {
      if (event.pointerType !== 'touch') return;
      clear();
      state.fired = false;
      state.x = event.clientX;
      state.y = event.clientY;
      const row = event.currentTarget;
      state.timer = setTimeout(() => fire(row), HOLD_MS);
    },
    onPointerMove: (event) => {
      if (state.timer && (Math.abs(event.clientX - state.x) > SLOP_PX || Math.abs(event.clientY - state.y) > SLOP_PX)) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    // Android reports a long press as a context menu; a mouse's right-click is left alone.
    onContextMenu: (event) => {
      if (!touchOnly()) return;
      event.preventDefault();
      if (!state.fired) fire(event.currentTarget);
    },
    // The finger's release after a hold is not a tap on the row.
    onClickCapture: (event) => {
      if (!state.fired) return;
      state.fired = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

export default rowHoldProps;
