export const initialHistory = { focus: null, compare: null, stack: [], pinned: null, expanded: false };

const snapshot = range => range ? { from: range.from, to: range.to } : null;

export function historyReducer(state, action) {
  switch (action.type) {
    case 'focus': {
      const focus = snapshot(action.range);
      if (!focus || (focus.from === state.focus?.from && focus.to === state.focus?.to)) return state;
      return { ...state, focus, pinned: null, stack: [...state.stack, state.focus] };
    }
    case 'wider':
      if (!state.stack.length) return state;
      return { ...state, focus: state.stack.at(-1), pinned: null, stack: state.stack.slice(0, -1) };
    case 'breakdown':
      return { ...state, breakdown: { ...snapshot(action.range), start: action.start } };
    case 'compare':
      return { ...state, compare: snapshot(action.range) };
    case 'pin':
      return { ...state, pinned: snapshot(action.range) };
    case 'expand':
      return { ...state, expanded: action.expanded };
    case 'reset':
      return initialHistory;
    default:
      return state;
  }
}
