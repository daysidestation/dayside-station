import { Component, useLayoutEffect, useRef } from 'react';
import { ErrorState, LoadingState } from '../states.jsx';
import { Button } from '../Button.jsx';
import { useRetryRegion } from '../useRetryRegion.js';

class RegionBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  retry = async () => {
    if (this.pending) return;
    this.pending = true;
    try {
      await this.props.retry();
      this.setState({ error: null });
    } catch (error) {
      this.setState({ error });
    } finally {
      this.pending = false;
    }
  };
  render() {
    if (this.state.error) return <ErrorState error={this.state.error} onRetry={this.retry} />;
    return this.props.children;
  }
}

function ScopedContent({ owner, phase, retry, error, children }) {
  const settled = useRef(false);
  useLayoutEffect(() => {
    if (phase === 'ready') settled.current = true;
    if (phase === 'loading') settled.current = false;
  }, [phase]);
  const showContent = owner && (phase === 'ready' || (settled.current && phase !== 'loading'));

  return <RegionBoundary retry={retry}>
    {showContent && children}
    {phase === 'failed' && (showContent
        ? <div className="ds-chrome-region__notice" role="alert">Refresh failed. <Button density="compact" onClick={retry}>Retry</Button></div>
        : <ErrorState error={error} onRetry={retry} />)}
    {!showContent && phase !== 'failed' && <LoadingState role="status" />}
  </RegionBoundary>;
}

export function ChromeRegion({ owner, resourceKey, phase, minBlockSize, retry, ...content }) {
  const busy = phase === 'loading' || phase === 'refreshing';
  const { regionProps, retry: retryHere } = useRetryRegion(retry, busy);
  return <div className="ds-chrome-region" style={{ minBlockSize }} {...regionProps}>
    <ScopedContent key={JSON.stringify([owner, resourceKey])} {...content}
      owner={owner} phase={phase} retry={retryHere} />
  </div>;
}
