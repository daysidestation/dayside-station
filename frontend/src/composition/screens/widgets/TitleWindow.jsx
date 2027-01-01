import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { encodeContentId, windowContentId } from '../../../lib/contentIdPath.js';
import { catalogReference, gameReference } from '../../../../../shared/contracts/media/itemFormat.mjs';
import useDocumentTitle from '../../../hooks/useDocumentTitle.js';
import getLogger from '../../../lib/logging/Logger.js';
import { getActionBus } from '../../../../../__capabilities/screen-host/browser/input.mjs';
import { useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { openWayOf, pictureUrl } from '../../../../../__app_modules/media/media-library/browser/ways.mjs';
import { readFitnessPage } from '../../../../../__app_modules/wellness/fitness/browser/ways.mjs';
import { isNotationId } from '../../../../../__app_modules/learning/piano/browser/score-pages.mjs';
import { TitleWindowShape } from './TitleWindowShape.jsx';
import './TitleWindow.css';

const GameWindow = lazy(() => import('../../../../../__app_modules/games/emulator/browser/standalone.mjs'));
const ArtMode = lazy(() => import('./ArtMode.jsx'));
const ScoreWindow = lazy(() => import('../../../../../__app_modules/learning/piano/browser/score-window.mjs')
  .then((module) => ({ default: module.ScoreWindow })));

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'title-window' });
  return _logger;
}

/** A list between two of its items must not close the window. */
const CLOSE_GRACE_MS = 1500;

/** One picture as art mode takes it. */
export const artOf = ({ title, metadata = {}, ...record }) => ({
  mode: 'single',
  panels: [{ image: pictureUrl({ ...record, metadata }), meta: {
    title, artist: metadata.artist ?? null, date: metadata.date ?? null, width: metadata.width ?? null, height: metadata.height ?? null,
  } }],
  // An installed artwork is shown with its credits.
  ...(String(record.id).startsWith('starter:') && { starter: { id: record.id, metadata, credits: metadata.credits ?? [] } }),
});

/**
 * One title in a window of its own (/content/<content-id> or /content/games/<system>/<game>), opened in what its kind opens in (the Library's
 * lib/openWays.js). The address keeps the title, so a reload opens it again. The window closes with the title.
 */
export default function TitleWindow({
  item = windowContentId(window.location),
  go = (href) => window.location.replace(href),
  close = () => window.close(),
}) {
  const { hasOverlay } = useScreenOverlay();
  const [shown, setShown] = useState(null); // { way, record, picture } once it is known
  const [failed, setFailed] = useState(!item);
  const [attempt, setAttempt] = useState(0);
  useDocumentTitle(shown?.record.title ?? null);
  const goRef = useRef(go);
  goRef.current = go;
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!item) return undefined;
    let live = true;
    setFailed(false);
    (async () => {
      // Consoles have a list endpoint and no playable item record.
      const record = gameReference(item)?.startsWith('console:') ? { id: item, type: 'console' }
        : { ...await DaysideAPI(`api/v1/info/${encodeContentId(catalogReference(item))}`), id: item };
      // Fitness not answering is no reason to refuse the video: it plays.
      const fitness = await readFitnessPage(record).catch((error) => { logger().warn('title-window.fitness-unknown', { item, error: error.message }); return null; });
      if (!live) return;
      const opens = openWayOf(record, { isScore: isNotationId, fitnessPage: () => fitness });
      logger().info('title-window.open', { item, way: opens.way, href: opens.href ?? null });
      if (opens.way === 'page') { goRef.current(opens.href); return; }
      setShown({ ...opens, record, ...(opens.way === 'art' && { picture: artOf(record) }) });
      if (opens.way === 'read') getActionBus().emit('display:content', { id: item });
      else if (opens.way === 'play') getActionBus().emit('media:play', { contentId: item });
      else if (opens.way === 'queue') getActionBus().emit('media:queue', { contentId: item });
    })().catch((error) => {
      logger().warn('title-window.failed', { item, error: error.message });
      if (live) setFailed(true);
    });
    return () => { live = false; };
  }, [item, attempt]);

  const opened = useRef(false);
  useEffect(() => {
    if (hasOverlay) { opened.current = true; return undefined; }
    if (!opened.current) return undefined;
    const timer = setTimeout(() => closeRef.current(), CLOSE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [hasOverlay]);
  const leave = useCallback(() => closeRef.current(), []);

  if (failed) {
    return (
      <div className="title-window__failed" role="alert">
        <p>{item ? 'This could not be opened.' : 'There is no title to open.'}</p>
        {item && <button type="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>}
      </div>
    );
  }
  if (!shown) return <TitleWindowShape />;
  return (
    <Suspense fallback={<TitleWindowShape />}>
      {shown.way === 'game' && <GameWindow target={shown} onLeave={leave} />}
      {shown.way === 'art' && <div className="title-window__art"><ArtMode picture={shown.picture} onExit={leave} /></div>}
      {shown.way === 'score' && <ScoreWindow contentId={item} />}
    </Suspense>
  );
}
