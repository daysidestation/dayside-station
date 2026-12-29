import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDismissLayer } from '@/lib/ui/dismiss/useDismissLayer.js';
import { useHotkey } from '@/lib/hooks/useHotkey.js';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import "./DocumentOverlay.scss";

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

  return createPortal(
    <div ref={root} className="feed-document-overlay" role="dialog" aria-modal="true" aria-label={title || 'Document'} tabIndex={-1}>
      <Suspense fallback={null}>
        <Player play={play} clear={onClose} playerType="feed-document" />
      </Suspense>
      <Button bare type="button" className="feed-document-overlay__close ds-touch-target" onClick={onClose} aria-label="Close document">
        <UiIcon name="close" size={20} />
      </Button>
    </div>,
    document.body,
  );
}
