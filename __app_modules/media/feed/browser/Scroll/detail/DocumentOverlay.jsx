import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { Skeleton } from '@/lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '@/lib/ui/useLoadingRegion.js';
import { lazy, Suspense, useLayoutEffect, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDismissLayer } from '@/lib/ui/dismiss/useDismissLayer.js';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import "./DocumentOverlay.scss";

function DocumentPageShape() {
  return <div aria-hidden="true" style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
    <Skeleton style={{ aspectRatio: '3 / 4', width: 'min(100%, 75vh)' }} />
  </div>;
}

function DocumentWait({ timing }) {
  useLayoutEffect(() => { timing.begin(); }, [timing]);
  return <DataSlot timing={timing} name="document" outcome="loading"
    placeholder={DocumentPageShape} style={{ height: '100%' }} />;
}

function ReaderReady({ timing }) {
  useLayoutEffect(() => { timing.finish('loaded'); }, [timing]);
  return null;
}

const Player = lazy(() => import("../../../../media-library/browser/playback.mjs"));

/**
 * A page-based document over the whole feed, on this device: the shared Player
 * with the document's content id, opened at the article.
 *
 * @param {{contentId: string, page: number, range?: [number, number]}} props.reading
 */
export default function DocumentOverlay({ reading, title, onClose }) {
  const root = useRef(null);
  const stacked = useDismissLayer(true, onClose);
  // One object for the life of the overlay: Player treats a new `play` object as new media.
  const play = useMemo(() => ({ contentId: reading.contentId, page: reading.page, range: reading.range }),
    [reading.contentId, reading.page, reading.range?.[0], reading.range?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const before = document.activeElement;
    root.current?.focus();
    return () => { if (before instanceof HTMLElement) before.focus(); };
  }, []);

  // With no dismiss stack above, Escape is taken here, before the article's own handlers see it.
  useHotkey('escape', () => {
    if (stacked) return false;
    onClose();
    return undefined;
  }, { target: 'window', capture: true, stopPropagation: true, allowModifiers: true });

  const timing = useLoadingRegion('DocumentOverlay', 'reader', null, 'code');
  return createPortal(
    <div ref={root} className="feed-document-overlay" role="dialog" aria-modal="true" aria-label={title || 'Document'} tabIndex={-1}>
      <Suspense fallback={<DocumentWait timing={timing} />}>
        <ReaderReady timing={timing} />
        <Player play={play} clear={onClose} playerType="feed-document" />
      </Suspense>
      <Button bare type="button" className="feed-document-overlay__close ds-touch-target" onClick={onClose} aria-label="Close document">
        <UiIcon name="close" size={20} />
      </Button>
    </div>,
    document.body,
  );
}
