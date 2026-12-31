import { useCallback, useEffect, useRef } from 'react';
import './sharedBook.scss';
import { DocumentReader } from '../../../../../__capabilities/playback/browser/reader.mjs';

/**
 * One end's copy of the book both are reading. Whoever leads turns the pages; the other end's follows and ignores its
 * own keys and touches. A wide screen can show two pages where a tall one shows one: each shows the page agreed on.
 */
export function SharedBook({ activity, at: { page }, leading, onMove }) {
  const control = useRef(null);
  const latest = useRef({}); latest.current = { page, leading, onMove };
  const pages = useRef([]); // what this end shows now
  const settle = useCallback(() => {
    const { page: wanted, leading: mine } = latest.current;
    if (!mine && pages.current.length && !pages.current.includes(wanted)) control.current?.({ action: 'goTo', page: wanted });
  }, []);
  useEffect(settle, [page, leading, settle]);
  const onPlace = useCallback((place, turned) => {
    pages.current = place.pages;
    if (!latest.current.leading) settle();
    else if (turned && !place.pages.includes(latest.current.page)) latest.current.onMove({ page: place.page });
  }, [settle]);
  return <div className="visit-book" inert={leading ? undefined : ''}>
    <DocumentReader key={activity.opening} contentId={activity.id} manifestUrl={'/api/v1/content/manifest/' + activity.id.replace(':', '/')}
      page={page} controlRef={control} onPlace={onPlace} following={!leading} referenceOnly />
  </div>;
}
