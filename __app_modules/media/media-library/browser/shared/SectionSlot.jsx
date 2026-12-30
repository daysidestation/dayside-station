import React, { useLayoutEffect } from 'react';
import { Title } from '@mantine/core';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useRetryRegion } from '@/lib/ui/useRetryRegion.js';
import { ReadSlot } from './ReadSlot.jsx';
import { useEnded } from './waits.jsx';

/** A start-page section's heading, as TileLine draws it. */
export function SectionHead({ title, level = 2 }) {
  return <div className="home-row-head"><Title order={level} className={`home-row-title${level === 3 ? ' home-row-title--sub' : ''}`}>{title}</Title></div>;
}

/**
 * A section of a page made of several reads: a ReadSlot that also holds the height a
 * reader has already seen, and can take no room at all until it has something to say.
 *
 * `placeholder` is the section's own shape, without its heading: that is `header`,
 * which stands while the section loads and after a failure (null: the section is
 * under a heading of its own).
 * `slotClass` lays the heading out over the shape as the loaded section does.
 * `reserve={false}` is for a section that is usually absent.
 * `keepEmpty={false}` gives the held height up once the answer is empty: for a section whose
 * heading stays, where the blank would read as something missing.
 */
export function SectionSlot({ name, resource, items, placeholder, children, className, empty, header = <SectionHead title={name} />, slotClass = 'home-row', reserve = true, keepEmpty = true, ...props }) {
  const ended = useEnded(dataOutcome({ ...resource, isEmpty: () => items?.length === 0 }), resource.reload);
  const { outcome } = ended;
  // Keep focus on the same region through retries, even when the answer is empty.
  const { regionProps, retry } = useRetryRegion(ended.retry, outcome === 'loading' || resource.revalidating);
  // Once the bottom edge has painted in view, collapsing this slot would
  // move something the reader can already see. Off-screen slots may shrink.
  const region = regionProps.ref;
  useLayoutEffect(() => {
    const element = region.current;
    if (outcome === 'empty' && !keepEmpty) {
      element.style.minHeight = '';
      delete element.dataset.reserved;
    }
    if (outcome !== 'loading' || !reserve) return;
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
  }, [name, outcome, region, reserve, keepEmpty]);
  const stands = outcome === 'failed' || (outcome === 'loading' && reserve);
  const stale = Boolean(resource.error) && !resource.revalidating && (outcome === 'loaded' || outcome === 'empty');
  return (
    <div {...props} {...regionProps} data-job={name} data-outcome={outcome} className={className}>
      {outcome === 'empty' ? empty : outcome === 'loaded' ? children : null}
      {(stands || stale) && (
        <ReadSlot name={name} outcome={outcome} error={resource.error} placeholder={placeholder} onRetry={retry} refreshFailed={stale}
          className={stands && header ? slotClass : ''}
          header={stands ? header : null} />
      )}
    </div>
  );
}
