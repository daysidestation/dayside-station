import { ResumeChapter } from '../household/ResumeChapter.jsx';
// frontend/src/modules/Media/household/PlayedEarlier.jsx
// "Played earlier" in every screen's queue panel, local or remote (FIND.11a):
// that screen's plays, newest first, each with picture, title and the time it
// played — shuffled and "keep similar things playing" runs included, because
// every start is a ledger row (GET /api/v1/media/screens/:id/played-earlier).
// Each row has the same verbs as anywhere else, including favourites.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Text } from '@mantine/core';
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { ArtFrame, ArtShape } from "../shared/ArtFrame.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { useEnded } from "../shared/waits.jsx";
import { onApiResourceRefused, reportApiResourceRefusal, useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { SkeletonText, dataOutcome } from '@/lib/ui';
import mediaLog from "../logging/mediaLog.js";
import { playedEarlierPath } from "./householdApi.js";
import { playedAtLabel, readableTitle, toItem } from "./householdModel.js";
import { useFavourites, householdResourceLogger } from "./useHousehold.js";
import { useItemVerbs } from "./useItemVerbs.jsx";
import { ItemMenu } from "./ItemMenu.jsx";
import "./PlayedEarlier.scss";
import { onAnswersForgotten } from './personsAnswers.js';
import { ReadSlot } from '../shared/ReadSlot.jsx';

// Smart long lists (2026-11-26): the ten most recent first, then pages of 20.
export const FIRST_PAGE = 10;
const PAGE = 20;
const MAX = 200;
// Limits are overlapping views of the same screen history. Retire the other
// limits (including an in-flight PeekLastOn) without starting another GET.
let withdrawing = false;
onApiResourceRefused((path, error) => {
  if (withdrawing || !path?.startsWith('api/v1/media/screens/') || !path.includes('/played-earlier?limit=')) return;
  const prefix = path.slice(0, path.lastIndexOf('=') + 1);
  withdrawing = true;
  try {
    for (let limit = FIRST_PAGE; limit < MAX + PAGE; limit += PAGE) {
      const key = prefix + Math.min(limit, MAX);
      if (key !== path) reportApiResourceRefusal(key, error);
    }
  } finally { withdrawing = false; }
});

const INVALID_HISTORY_RESPONSE = Object.freeze(new Error('The history response did not include a valid item list.'));
// A music queue moves on every few minutes; refresh at most this often.
export const REFRESH_MIN_MS = 60_000;

/**
 * @param {object} props
 * @param {string} props.screenId   this device's id (local) or the remote screen's id
 * @param {string|null} [props.currentContentId] refetch when the screen moves on
 * @param {boolean} [props.waiting] the page around it is not settled yet: hold the list's space
 */
export function PlayedEarlier({ screenId, currentContentId = null, waiting = false }) {
  return screenId ? <ScreenHistory key={screenId} {...{ screenId, currentContentId, waiting }} /> : null;
}

function ScreenHistory({ screenId, currentContentId, waiting }) {
  const [limit, setLimit] = useState(FIRST_PAGE);
  const path = playedEarlierPath(screenId, { limit });
  const { data, hasResult, loading, error, reload, revalidating } = useApiResource(path, {
    swr: true, label: 'media-played-earlier', logger: householdResourceLogger,
  });
  const busy = loading || revalidating;
  const region = useRef(null);
  // When the screen moves on, what it played becomes "earlier" — refresh,
  // but not on every track of a music queue.
  const lastRefreshRef = useRef(Date.now());
  const firstItemRef = useRef(currentContentId);
  const trailingRef = useRef(null);
  useEffect(() => {
    if (currentContentId === firstItemRef.current) return;
    firstItemRef.current = currentContentId;
    const now = Date.now();
    const wait = lastRefreshRef.current + REFRESH_MIN_MS - now;
    if (trailingRef.current) { clearTimeout(trailingRef.current); trailingRef.current = null; }
    if (wait > 0) {
      // Inside the window: refresh when it ends, so the last change is not lost.
      trailingRef.current = setTimeout(() => {
        trailingRef.current = null;
        lastRefreshRef.current = Date.now();
        reload();
      }, wait);
      return;
    }
    lastRefreshRef.current = now;
    reload();
  }, [currentContentId, reload]);
  useEffect(() => () => { if (trailingRef.current) clearTimeout(trailingRef.current); }, []);
  // A longer page is another read: the rows on the page stay until it answers.
  const [kept, setKept] = useState(null);
  useLayoutEffect(() => onAnswersForgotten(() => setKept(null)), []);
  useLayoutEffect(() => onApiResourceRefused(key => {
    if (key === path) setKept(null);
  }), [path]);
  // Keep pagination with the last valid rows. A pending or failed expansion
  // must not offer the next step until this one succeeds.
  const valid = Array.isArray(data?.items);
  const known = valid ? data.items : kept?.items;
  const shownLimit = valid ? limit : kept?.limit;
  if (valid && (known !== kept?.items || limit !== kept.limit)) setKept({ items: known, limit });
  const items = known ?? [];
  const invalidResponse = hasResult && !Array.isArray(data?.items);
  const readError = error ?? (!busy && invalidResponse ? INVALID_HISTORY_RESPONSE : null);

  useEffect(() => {
    if (hasResult && !invalidResponse) mediaLog.playedEarlierShown({ screenId, count: items.length, limit });
  }, [data, hasResult, invalidResponse]); // eslint-disable-line react-hooks/exhaustive-deps

  const { outcome, retry } = useEnded(dataOutcome({
    data: known, loading: waiting || busy, error: readError, isEmpty: (rows) => rows.length === 0,
  }), reload, { of: screenId });

  return (
    <section className="played-earlier" data-testid="played-earlier" aria-labelledby="played-earlier-title" ref={region} tabIndex={-1}>
      <Text component="h2" className="played-earlier-title" id="played-earlier-title">Played earlier</Text>
      <ReadSlot componentId="PlayedEarlier" regionId="PlayedEarlier" name="what played here" outcome={outcome} error={readError} placeholder={PlayedEarlierShape} onRetry={retry}
        refreshing={busy && known != null} refreshFailed={!!readError && !busy} data-testid={outcome === 'loading' ? 'played-earlier-loading' : undefined}
        empty={<Text size="sm" c="dimmed" data-testid="played-earlier-empty">Nothing has played here yet.</Text>}>
        <HistoryRows items={items} />
        {items.length >= shownLimit && shownLimit < MAX && (
          <Button className="played-earlier-more" disabled={shownLimit !== limit} variant="subtle" color="gray" size="sm" data-testid="played-earlier-more"
            onClick={() => {
              region.current?.focus?.({ preventScroll: true });
              mediaLog.listMoreExpanded({ surface: 'played-earlier', shown: items.length, hidden: null });
              setLimit(value => Math.min(MAX, value + PAGE));
            }}>
            Show more
          </Button>
        )}
      </ReadSlot>
    </section>
  );
}

// Unmount the verb owner too, so an open picker cannot outlive the rows.
function HistoryRows({ items }) {
  const favourites = useFavourites();
  const { run, overlays } = useItemVerbs();
  return (
    <>
      <ArtCollection as="ul" className="played-earlier-list" items={items}>
        {items.map((row, index) => {
          const title = readableTitle(row);
          const item = toItem({ ...row, title, kind: 'item' });
          if (!item) return null;
          const testId = `played-earlier-${index}`;
          const context = [row.grandparentTitle, playedAtLabel(row.startedAt ?? row.localTime)].filter(Boolean).join(' · ');
          return (
            <li key={`${row.contentId}-${row.startedAt}`} className="played-earlier-row" data-testid={testId} data-content-id={row.contentId}>
              <PlainButton
                className="played-earlier-main"
                data-testid={`${testId}-play`}
                aria-label={`Open ${title}`}
                aria-description={context || undefined}
                onClick={() => run('open', item, { via: 'played-earlier' })}
              >
                <ArtFrame item={row} />
                <span className="played-earlier-text">
                  <span className="played-earlier-name" title={title}>{title}<ResumeChapter row={row} /></span>
                  <span className="played-earlier-meta" data-testid={`${testId}-when`}>{context}</span>
                </span>
              </PlainButton>
              {/* Where the tap was, for the play's context (media tech doc, "The item channel"). */}
              <ItemMenu item={item} onVerb={kind => run(kind, item, { entryPoint: { point: 'history', position: index } })}
                favourite={favourites.has(item.id)} testId={testId} />
            </li>
          );
        })}
      </ArtCollection>
      {overlays}
    </>
  );
}

/** The first page of rows, before they are read. */
export function PlayedEarlierShape({ count = FIRST_PAGE }) {
  return (
    <ArtCollection as="div" className="played-earlier-list" items={[]} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="played-earlier-row">
          <div className="played-earlier-main">
            <ArtShape />
            <span className="played-earlier-text">
              <span className="played-earlier-name"><SkeletonText width={i % 2 ? '9em' : '12em'} /></span>
              <span className="played-earlier-meta"><SkeletonText width="8em" /></span>
            </span>
          </div>
        </div>
      ))}
    </ArtCollection>
  );
}

export default PlayedEarlier;
