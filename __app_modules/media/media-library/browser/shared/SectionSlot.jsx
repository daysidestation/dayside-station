import React, { useLayoutEffect } from 'react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import Skeleton from '@/lib/ui/Skeleton.jsx';
import { useRetryRegion } from '@/lib/ui/useRetryRegion.js';
import { LoadErrorLine } from './LoadErrorLine.jsx';

function Rows({ count }) {
  return <div className="home-row">
    {Array.from({ length: count }, (_, i) => <Skeleton key={i} height={56} radius="sm" />)}
  </div>;
}

// Keep focus on the same region through retries, even when the answer is empty.
// `reserve={false}` is for a section that is usually absent: it takes no room until it has something to say.
export function SectionSlot({ name, resource, items, rows = 1, children, className, empty, errorKind, heading = true, reserve = true, ...props }) {
  const outcome = dataOutcome({ ...resource, isEmpty: () => items?.length === 0 });
  const { regionProps, retry } = useRetryRegion(resource.reload, outcome === 'loading' || resource.revalidating);
  // Once the bottom edge has painted in view, collapsing this slot would
  // move something the reader can already see. Off-screen slots may shrink.
  const region = regionProps.ref;
  useLayoutEffect(() => {
    if (outcome !== 'loading' || !reserve) return;
    const element = region.current;
    const hold = () => {
      const { top, bottom, height } = element.getBoundingClientRect();
      // Favourites ends the Find column. Keep History below a partially
      // visible placeholder until navigation, even if History starts off screen.
      const edge = name === 'Favourites' ? top : bottom;
      if (!height || edge > window.innerHeight) return;
      element.style.minHeight = height + 'px';
      element.dataset.reserved = 'true';
    };
    const frame = requestAnimationFrame(hold);
    window.addEventListener('scroll', hold, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', hold, true);
    };
  }, [name, outcome, region, reserve]);
  const failure = errorKind && resource.error && (
    <LoadErrorLine kind={errorKind} testId={`home-${errorKind}-error`} onRetry={retry} />
  );
  return (
    <div {...props} {...regionProps} data-job={name} data-outcome={outcome} className={className}>
      {failure}
      {outcome === 'empty' ? empty : outcome === 'loaded' ? children : !failure && (reserve || outcome !== 'loading') && (
        <DataSlot name={name} outcome={outcome} placeholder={Rows} count={rows} onRetry={retry}
          header={heading && outcome === 'loading' ? <h2 className="home-row-title">{name}</h2> : null} />
      )}
    </div>
  );
}
