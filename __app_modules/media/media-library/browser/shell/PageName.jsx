// shell/PageName.jsx
// The page's own name comes first in the window's title and its history ("Movies · Dayside Library"), and is
// said once to a screen reader when the page changes. The first page is not: the browser says its title itself.
import React, { useEffect, useRef, useState } from 'react';
import '../shared/SrOnly.scss';
import { useNav } from './NavProvider.jsx';

const LIBRARY = 'Dayside Library';

export function PageName() {
  const { pageName, arrival, params } = useNav();
  const [said, setSaid] = useState('');
  // A withdrawn shelf title must not be announced again on the next page.
  if (params?.shelf && said && said !== pageName) setSaid('');
  const told = useRef(arrival);
  useEffect(() => {
    const before = document.title;
    return () => { document.title = before; };
  }, []);
  useEffect(() => { document.title = pageName ? `${pageName} · ${LIBRARY}` : LIBRARY; }, [pageName]);
  useEffect(() => {
    // A page opened by its id says its name when that has been read.
    if (!pageName || told.current === arrival) return;
    told.current = arrival;
    setSaid(pageName);
  }, [arrival, pageName]);
  return <div className="media-sr-only" role="status" data-testid="page-name">{said}</div>;
}

export default PageName;
