import { Component } from 'react';

export function Unavailable() {
  return <p role="alert">This activity is unavailable.</p>;
}

/** Isolate a provider component. A new opening or picker key resets its boundary. */
export class StageError extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    const { children, fallback = <Unavailable /> } = this.props;
    return this.state.failed ? fallback : children;
  }
}
