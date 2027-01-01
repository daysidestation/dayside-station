import { ListShape } from '../LoadingLayouts.jsx';
import { Component, useLayoutEffect, useRef } from 'react';
import { ErrorState, LoadingState } from '../states.jsx';
import { DataSlot } from '../DataSlot.jsx';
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

function ScopedContent({ owner, phase, retry, error, placeholder, children }) {
  const settled = useRef(false);
  useLayoutEffect(() => {
    if (phase === 'ready') settled.current = true;
    if (phase === 'loading') settled.current = false;
  }, [phase]);
  const showContent = owner && (phase === 'ready' || (settled.current && phase !== 'loading'));

  if (placeholder && !showContent) {
    return <RegionBoundary retry={retry}>
      <DataSlot componentId="ChromeRegion.ScopedContent" regionId="placeholder" name="profile" outcome={phase === 'failed' ? 'failed' : 'loading'}
        placeholder={placeholder} onRetry={retry}
        refused={error?.message && <>
          <span>Couldn’t load profile</span>
          <details className="ds-state__technical">
            <summary>Details</summary>
            <p className="ds-state__detail">{error.message}</p>
          </details>
          <Button density="compact" variant="secondary" onClick={retry}>Retry</Button>
        </>} />
    </RegionBoundary>;
  }

  return <RegionBoundary retry={retry}>
    {showContent && children}
    {phase === 'failed' && (showContent
        ? <div className="ds-chrome-region__notice" role="alert">Refresh failed. <Button density="compact" onClick={retry}>Retry</Button></div>
        : <ErrorState error={error} onRetry={retry} />)}
    {!showContent && phase !== 'failed' && <LoadingState componentId="ScopedContent" regionId="list"
      placeholder={ScopedContentListShape} role="status" />}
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

function ScopedContentListShape() {
  return <ListShape count={1} icon="avatar" />;
}
