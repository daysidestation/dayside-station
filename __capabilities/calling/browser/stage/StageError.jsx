import { Component } from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

export function Unavailable() {
  return <p role="alert">This activity is unavailable.</p>;
}

/** Isolate a provider component. A new opening or picker key resets its boundary. */
export class StageError extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error) {
    getLogger().child({ component: 'call-stage' }).error('call-stage.provider-failed', { provider: this.props.provider ?? null, reason: error?.message });
  }

  render() {
    const { children, fallback = <Unavailable /> } = this.props;
    return this.state.failed ? fallback : children;
  }
}
