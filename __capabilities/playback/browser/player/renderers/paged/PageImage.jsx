import { useEffect, useRef, useState } from 'react';

/** A page image at the width it is drawn; the server snaps it to the size it keeps. */
function sizedUrl(url, width) {
  if (!(width > 0)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${Math.ceil(width)}`;
}

/** A page's picture: fetched from the station, or drawn here by a page that can `draw` itself. */
export function PageImage({ page, width, onError, ...rest }) {
  const [drawn, setDrawn] = useState(null);
  const failed = useRef(onError);
  failed.current = onError;
  const wanted = Math.ceil(width);
  useEffect(() => {
    if (!page.draw) return undefined;
    let current = true;
    page.draw(wanted).then((url) => { if (current) setDrawn(url); }, () => { if (current) failed.current?.(); });
    return () => { current = false; };
  }, [page, wanted]);
  return <img draggable={false} {...rest} src={page.draw ? drawn ?? undefined : sizedUrl(page.url, width)} onError={onError} />;
}

/** A small picture of a page that draws itself, made once it is scrolled to. */
export function PageThumbnail({ page }) {
  const [node, setNode] = useState(null);
  const [drawn, setDrawn] = useState(null);
  useEffect(() => {
    if (!node || typeof IntersectionObserver !== 'function') return undefined;
    let current = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      page.draw(300, true).then((url) => { if (current) setDrawn(url); }, () => {});
    });
    observer.observe(node);
    return () => { current = false; observer.disconnect(); };
  }, [node, page]);
  return drawn ? <img src={drawn} alt="" decoding="async" draggable={false} /> : <i ref={setNode} aria-hidden="true" />;
}
