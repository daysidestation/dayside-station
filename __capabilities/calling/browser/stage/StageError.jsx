import { Component } from 'react';

export function Unavailable() {
  return <p role="alert">This activity is unavailable.</p>;
}

/** Keyed by opening so a broken activity cannot take out the call or its successor. */
export class StageError extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    return this.state.failed ? <Unavailable /> : this.props.children;
  }
}
