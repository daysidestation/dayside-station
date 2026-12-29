import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { useReadingActivity } from '../useReadingActivity.js';
import { isRefusal, refuseItem, StarterCredits } from '../../../../starter-library/browser/public.mjs';
import { isPageUrl } from '@shared-contracts/reading/pageManifest.mjs';
import DocumentReader from './paged/DocumentReader.jsx';
import { useSavedPlace } from './paged/useSavedPlace.js';
import './PagedReader.css';

const bookPath = /^\/api\/v1\/starter-library\/books\/[a-f0-9]{64}\//;
const pagePath = /^\/api\/v1\/starter-library\/assets\/[a-z0-9][a-z0-9._-]{0,127}\/[a-f0-9]{64}$/;
const recheckMs = 5000;
const deadlineMs = 3000;

async function fetchReviewed(url, signal) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal });
  if (!response.ok) throw Object.assign(new Error('Page unavailable'), { status: response.status });
  return response;
}

function useReviewedPage(manifestUrl, index, totalPages) {
  const [view, setView] = useState(null);

  useEffect(() => {
    if (!manifestUrl) return undefined;
    let active = true;
    let timer;
    let request;
    let image;
    let imageUrl;
    // This page has passed a check. From then on only a refusal closes it.
    let opened = false;

    function releaseImage() {
      if (image) URL.revokeObjectURL(image);
      image = null;
      imageUrl = null;
    }

    async function check() {
      if (request) return;
      clearTimeout(timer);
      request = new AbortController();
      const { signal } = request;
      const deadline = setTimeout(() => request.abort(), deadlineMs);
      try {
        const response = await fetchReviewed(manifestUrl, signal);
        const manifest = await response.json();
        const page = manifest?.pages?.[index - 1];
        if (manifest?.totalPages !== totalPages || manifest.pages?.length !== totalPages || !manifest.credits?.length
          || page?.index !== index || typeof page.url !== 'string' || !pagePath.test(page.url)
          || !page.description) refuseItem('Page unavailable');
        // Another picture than the one shown must pass its own check first.
        if (page.url !== imageUrl) opened = false;
        const blob = page.url !== imageUrl ? await (await fetchReviewed(page.url, signal)).blob() : null;
        if (!active) return;
        if (signal.aborted) throw new Error('Page unavailable');
        if (blob && !blob.type.startsWith('image/')) refuseItem('Page unavailable');
        if (blob) {
          releaseImage();
          image = URL.createObjectURL(blob);
          imageUrl = page.url;
        }
        opened = true;
        setView({ index, manifest, page, image });
      } catch (error) {
        if (active && (!opened || isRefusal(error))) {
          opened = false;
          releaseImage();
          setView({ index, unavailable: true });
        }
      } finally {
        clearTimeout(deadline);
        request = null;
        if (active) timer = setTimeout(check, recheckMs);
      }
    }

    function checkWhenVisible() {
      if (document.visibilityState === 'visible') check();
    }

    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', checkWhenVisible);
    return () => {
      active = false;
      clearTimeout(timer);
      request?.abort();
      releaseImage();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', checkWhenVisible);
    };
  }, [manifestUrl, index, totalPages]);

  return view?.index === index ? view : null;
}

function InstalledBook({ contentId, manifestUrl, totalPages }) {
  const [index, setIndex] = useState(1);
  useReadingActivity({ workId: contentId, page: index });
  const [failedImage, setFailedImage] = useState(null);
  const previousButton = useRef(null);
  const nextButton = useRef(null);
  const focusTransfer = useRef(null);
  const view = useReviewedPage(manifestUrl, index, totalPages);
  const unavailable = !manifestUrl || view?.unavailable || (failedImage && failedImage === view?.image);
  useLayoutEffect(() => {
    const transfer = focusTransfer.current;
    focusTransfer.current = null;
    if (transfer && (document.activeElement === transfer.from || document.activeElement === document.body)) {
      transfer.to.current?.focus();
    }
  }, [index]);

  function turn(offset) {
    const target = Math.max(1, Math.min(totalPages, index + offset));
    if (target === index) return;
    const focused = document.activeElement;
    if (target === 1 && focused === previousButton.current) {
      focusTransfer.current = { from: focused, to: nextButton };
    } else if (target === totalPages && focused === nextButton.current) {
      focusTransfer.current = { from: focused, to: previousButton };
    }
    setIndex(target);
  }

  function onNavigationKey(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    turn(event.key === 'ArrowLeft' ? -1 : 1);
  }

  return <section className="paged-reader" aria-label="Book reader">
    <header className="paged-reader__header">
      {!unavailable && view?.manifest && <h1>{view.manifest.title}</h1>}
      {manifestUrl && <nav className="paged-reader__controls" aria-label="Page navigation" onKeyDown={onNavigationKey}>
        <button ref={previousButton} type="button" onClick={() => turn(-1)} disabled={index === 1}>Previous page</button>
        <output aria-live="polite">Page {index} of {totalPages}</output>
        <button ref={nextButton} type="button" onClick={() => turn(1)} disabled={index === totalPages}>Next page</button>
      </nav>}
    </header>
    {unavailable ? <p role="status">Page unavailable</p> : view ? <>
      <figure className="paged-reader__page">
        <img src={view.image} alt={view.page.description} onError={() => setFailedImage(view.image)} />
        {(view.page.label !== 'Page ' + index || view.page.transcript) && <figcaption>
          {view.page.label !== 'Page ' + index && <h2>{view.page.label}</h2>}
          {view.page.transcript && <p>{view.page.transcript}</p>}
        </figcaption>}
      </figure>
      <details className="paged-reader__credits">
        <summary>Credits</summary>
        <StarterCredits records={view.manifest.credits} />
      </details>
    </> : <p role="status">Loading page…</p>}
  </section>;
}

function ReaderPlaceholder({ contentId }) {
  useReadingActivity({ workId: contentId });
  return <div className="paged-reader paged-reader--placeholder"><p>Paged Reader</p><p>{contentId}</p></div>;
}

/**
 * A document that comes back where it was left, and that a remote can read from.
 *
 * Its place is saved as its pages turn. While it is open it takes the screen receiver's `reading:command`
 * from the ActionBus and answers `reading:handled` with what the reader did. It hands the Player its place
 * (`getReading`), whose page the session bridge keeps in the queue row, and its way out
 * (`closeDocument`): a Stop closes a document.
 */
function SavedDocument({ onRegisterMediaAccess, ...props }) {
  const savePlace = useSavedPlace(props.contentId);
  const control = useRef(null);
  const place = useRef(null);

  const onPlace = useCallback((next, turned) => {
    place.current = next;
    savePlace(next, turned);
  }, [savePlace]);

  useEffect(() => {
    const bus = getActionBus();
    return bus.subscribe('reading:command', ({ commandId, ...command } = {}) => {
      const ok = control.current?.(command) === true;
      bus.emit('reading:handled', { commandId, ok });
    });
  }, []);

  useEffect(() => {
    if (typeof onRegisterMediaAccess !== 'function') return undefined;
    onRegisterMediaAccess({ getReading: () => place.current, closeDocument: () => control.current?.({ action: 'close' }) === true });
    return () => onRegisterMediaAccess({});
  }, [onRegisterMediaAccess]);

  return <DocumentReader {...props} controlRef={control} onPlace={onPlace} />;
}

/**
 * Starter Library books keep their own reviewed-page reader. Any other paged
 * source (Komga) reads from its page manifest in DocumentReader; an item with
 * no manifest gets the placeholder.
 */
export default function PagedReader({ contentId, initialData, page, range, clear, onRegisterMediaAccess }) {
  if (!contentId?.startsWith('starter:')) {
    const url = initialData?.manifestUrl;
    if (typeof url !== 'string' || !isPageUrl(url)) return <ReaderPlaceholder contentId={contentId} />;
    return <SavedDocument key={`${url}|${page ?? ''}|${range ?? ''}`} contentId={contentId} manifestUrl={url} page={page} range={range} clear={clear}
      savedPage={initialData.resume_position} onRegisterMediaAccess={onRegisterMediaAccess} />;
  }
  const { manifestUrl, totalPages } = initialData ?? {};
  const valid = typeof manifestUrl === 'string' && bookPath.test(manifestUrl)
    && manifestUrl.replace(bookPath, '') === encodeURIComponent(contentId)
    && Number.isSafeInteger(totalPages) && totalPages > 0;
  return <InstalledBook key={valid ? manifestUrl : contentId} contentId={contentId}
    manifestUrl={valid ? manifestUrl : null} totalPages={totalPages} />;
}
