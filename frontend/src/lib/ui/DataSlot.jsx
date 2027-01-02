import { useLoadingRegion } from './useLoadingRegion.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { createAppLogger } from './createAppLogger.js';
import { Button } from './Button.jsx';
import { SkeletonText } from './Skeleton.jsx';
import { useRetryRegion } from './useRetryRegion.js';
import './DataSlot.scss';

const log = createAppLogger('ui');
const reported = new Set();

// One wait often passes through several slots: the access check, then the code, then the
// data. Each takes over the fade where the last one was, so the shape appears once.
const APPEAR_DELAY_MS = 140;
const wait = { slots: 0, since: 0, ended: -Infinity };
function useAppearDelay(outcome) {
  const loading = outcome === 'loading';
  const [previous, setPrevious] = useState(loading ? null : outcome);
  const [since, setSince] = useState(0);
  if (previous !== outcome) setPrevious(outcome);
  if (loading && previous !== outcome) {
    const now = performance.now();
    if (!wait.slots && (previous === 'failed' || now - wait.ended > 100)) wait.since = now;
    // A retry after failure starts a new wait even if the failed shape
    // disappeared within the handoff window for access, code and data.
    setSince(previous === 'failed' ? 0 : now - wait.since);
  }
  useLayoutEffect(() => {
    if (!loading) return undefined;
    wait.slots += 1;
    return () => { wait.slots -= 1; wait.ended = performance.now(); };
  }, [loading]);
  return { animationDelay: `${Math.round(APPEAR_DELAY_MS - since)}ms` };
}

/** Stands in for a component that has not declared its shape. Seeing it is a defect, so it is logged. */
export function FallbackPlaceholder({ name = 'unknown' }) {
  if (!reported.has(name)) {
    reported.add(name);
    log.warn('ui.placeholder.missing', { name });
  }
  return <div className="ds-slot__fallback"><SkeletonText width="40%" /><SkeletonText width="90%" /><SkeletonText width="70%" /></div>;
}

/**
 * The space of a region that waits for data, in all four outcomes (see dataOutcome).
 *
 * `placeholder` is the component's own shape, drawn with the layout the real content
 * uses and sized in proportions. It holds the space while loading and after a failure,
 * so neither moves what is around it. `count` is passed on to it.
 *
 * `header` stays the same element throughout. `empty` is what a confirmed empty answer
 * shows: a node, 'reserve' to keep the space blank, or nothing to give the space up.
 * Give it up only where that cannot move something already seen.
 *
 * `refused`: what stands in place of the failure's message and Retry when the read was
 * refused and asking again would change nothing.
 */
export function DataSlot({
  componentId = 'DataSlot', regionId = 'content', timing, refreshing = false, waitType = 'api',
  name, outcome, placeholder: Placeholder, count, onRetry, refreshFailed = false, refused = null,
  header = null, empty = null, className = '', children, ...props
}) {
  const { regionProps, retry } = useRetryRegion(onRetry ?? noRetry, outcome === 'loading');
  const appear = useAppearDelay(outcome);
  const local = useLoadingRegion(componentId, regionId, timing ? null : outcome, waitType, !Placeholder);
  useLoadingRegion(componentId, regionId, refreshing && outcome !== 'loading' ? 'loading' :
    refreshFailed ? 'failed' : outcome === 'loading' ? 'cancelled' : outcome, 'refresh');
  // A mounted owner may keep reading after this slot leaves the screen.
  // Keep a reused node attached across a change of scope until it really leaves.
  const body = useRef(null);
  const active = useRef(null);
  useLayoutEffect(() => { active.current = timing ?? local; });
  useLayoutEffect(() => {
    const node = body.current;
    return () => { if (node) active.current.hide?.(node); };
  }, [outcome]);
  const shape = Placeholder ? <Placeholder count={count} /> : <FallbackPlaceholder name={componentId + '/' + regionId} />;
  const retryButton = onRetry && <Button density="compact" variant="secondary" onClick={retry}>Retry</Button>;

  return (
    <div {...props} {...regionProps} className={`ds-slot ds-slot--${outcome} ${className}`.trim()}>
      {header}
      {outcome === 'loading' && <div ref={body} className="ds-slot__body" style={appear} onAnimationStart={(timing ?? local).animation} aria-hidden="true">{shape}</div>}
      {outcome === 'failed' && (
        <div className="ds-slot__body">
          <div className="ds-slot__held" aria-hidden="true">{shape}</div>
          <div className="ds-slot__failed" role="alert">{refused ?? <><span>Couldn’t load {name}</span>{retryButton}</>}</div>
        </div>
      )}
      {outcome === 'empty' && (empty === 'reserve'
        ? <div className="ds-slot__held" aria-hidden="true">{shape}</div>
        : empty)}
      {outcome === 'loaded' && children}
      {refreshFailed && (outcome === 'loaded' || outcome === 'empty') && (
        <div className="ds-slot__stale" role="status">{refused ?? <><span>Couldn’t refresh {name}</span>{retryButton}</>}</div>
      )}
    </div>
  );
}

function noRetry() {}
