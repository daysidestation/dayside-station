import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { showFeedToast } from '../feedToasts.jsx';
import { SourcePanel, decodeEntities, repeatsTitle } from "./SourcePanel.jsx";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { useRefreshableRead } from "../../../../../frontend/src/lib/hooks/useRefreshableRead.js";
import { useRetryRegion } from "../../../../../frontend/src/lib/ui/useRetryRegion.js";
import { useFeedWorkspace } from "../FeedWorkspaceContext.jsx";
import { buildHeadlineGrid } from "./buildHeadlineGrid.js";
import "./Headlines.scss";
import { webLink } from "../../shared/webLink.mjs";
import { Button } from '@/lib/ui/Button.jsx';
import { Callout } from '@/lib/ui/Callout.jsx';
import { ErrorState, LoadingState, StateMessage } from '@/lib/ui/states.jsx';

export default function Headlines({ pageId }) {
  const [pages, setPages] = useState({});
  const [readState, setReadState] = useState(null);
  const [harvesting, setHarvesting] = useState(() => new Set());
  const [failedHarvest, setFailedHarvest] = useState(null);
  const [partialHarvestByPage, setPartialHarvestByPage] = useState({});
  const edition = useMemo(() => ({ pageId }), [pageId]);
  const activeReader = useRef(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'briefing' ? 'briefing' : 'outlets';
  const data = pages[pageId] || null;
  const { getLastVisit, markVisited, mutateItems, applyPendingMutations } = useFeedWorkspace();
  const previousVisit = useRef(getLastVisit('headlines'));
  const visitStarted = useRef(new Date().toISOString());

  useEffect(() => { markVisited('headlines', visitStarted.current); }, [markVisited]);

  const readEdition = useCallback(async (isCurrent, signal) => {
    const { pageId } = edition;
    setReadState({ edition, loading: true, error: null });
    try {
      const result = await DaysideAPI(`/api/v1/feed/headlines?page=${encodeURIComponent(pageId || '')}`, {}, 'GET', { signal });
      if (!isCurrent()) return;
      const sources = Object.fromEntries(Object.entries(result.sources || {}).map(([id, source]) => [id, { ...source, items: applyPendingMutations(source.items || []) }]));
      const briefing = (result.briefing || []).map(story => {
        const coverage = applyPendingMutations(story.coverage || []);
        return { ...story, coverage, state: coverage[0]?.state || story.state };
      });
      setPages(current => ({ ...current, [pageId]: { ...result, sources, briefing } }));
      setReadState({ edition, loading: false, error: null });
    } catch {
      if (isCurrent()) setReadState({ edition, loading: false, error: 'This edition could not be refreshed.' });
    }
  }, [applyPendingMutations, edition]);
  const { reload } = useRefreshableRead(readEdition);

  useLayoutEffect(() => {
    activeReader.current = { edition, reload };
    return () => { activeReader.current = null; };
  }, [edition, reload]);
  useEffect(() => { reload(); }, [reload]);

  // A harvest may finish after navigation. Re-read only when its edition is visible.
  const getActiveReaderForEdition = () => {
    const reader = activeReader.current;
    return reader && reader.edition.pageId === pageId ? reader : null;
  };
  const refreshAfterHarvest = () => getActiveReaderForEdition()?.reload();

  const clearPartialHarvest = targetPageId => {
    setPartialHarvestByPage(current => {
      if (!current[targetPageId]) return current;
      const next = { ...current };
      delete next[targetPageId];
      return next;
    });
  };

  const triggerHarvestAll = async () => {
    setHarvesting(current => new Set(current).add(pageId));
    setFailedHarvest(null);
    clearPartialHarvest(pageId);
    try {
      const result = await DaysideAPI(`/api/v1/feed/headlines/harvest?page=${encodeURIComponent(pageId || '')}`, {}, 'POST');
      const errors = Number(result?.errors);
      const harvested = Number(result?.harvested);
      if (Number.isInteger(errors) && errors > 0) {
        setPartialHarvestByPage(current => ({ ...current, [pageId]: { errors, harvested } }));
      }
      await refreshAfterHarvest();
    } catch {
      const reader = getActiveReaderForEdition();
      if (reader) {
        setFailedHarvest(reader.edition);
        showFeedToast({ tone: 'error', title: 'Refresh failed', message: 'Showing the last available edition.' });
      }
    } finally {
      setHarvesting(current => {
        const next = new Set(current);
        next.delete(pageId);
        return next;
      });
    }
  };

  const reading = readState?.edition !== edition || readState.loading;
  const loading = reading || harvesting.has(pageId);
  const error = failedHarvest === edition
    ? 'Sources could not be refreshed. Existing headlines are still available; use Refresh all to try again.'
    : readState?.edition === edition && readState.error;
  const { regionProps, retry } = useRetryRegion(() => {
    setFailedHarvest(null);
    clearPartialHarvest(pageId);
    reload();
  }, reading);
  const initialLoading = loading && !data;

  const sources = data?.sources || {};
  const briefingStories = (data?.briefing || []).filter(story => !story.state?.isArchived);
  const grid = data?.grid;
  const rows = grid?.rows || [];
  const cols = grid?.cols || [];
  const cells = buildHeadlineGrid(sources, rows, cols);
  const partialHarvest = partialHarvestByPage[pageId];
  const partialHarvestMessage = partialHarvest
    ? partialHarvest.harvested > partialHarvest.errors
      ? `${partialHarvest.errors} of ${partialHarvest.harvested} sources could not refresh.`
      : `${partialHarvest.errors} source${partialHarvest.errors === 1 ? '' : 's'} could not refresh.`
    : null;
  const configWarningMessage = data?.configWarnings?.length
    ? `${data.configWarnings.length} source placement${data.configWarnings.length === 1 ? '' : 's'} need configuration attention.`
    : null;
  // Nothing to show and the read failed: the view itself is the error. With an edition on
  // screen, a failure is a note above it.
  const readFailed = !data && !!error && failedHarvest !== edition;

  const setView = nextView => {
    const next = new URLSearchParams(searchParams);
    if (nextView === 'outlets') next.delete('view'); else next.set('view', nextView);
    setSearchParams(next, { replace: true });
  };

  const updateHeadlineState = (item, action) => mutateItems([item], action, {
    onApply: updated => setPages(current => {
      const nextById = new Map(updated.map(value => [value.id, value]));
      return {
        ...current,
        [pageId]: {
          ...current[pageId],
          sources: Object.fromEntries(Object.entries(current[pageId]?.sources || {}).map(([id, source]) => [id, {
            ...source,
            items: (source.items || []).map(value => nextById.get(value.id) || value),
          }])),
          briefing: (current[pageId]?.briefing || []).map(story => {
            const coverage = (story.coverage || []).map(value => nextById.get(value.id) || value);
            return { ...story, coverage, state: coverage[0]?.state || story.state };
          }),
        },
      };
    }),
  }).catch(() => {});

  const content = initialLoading ? (
    <LoadingState componentId="Headlines" regionId="list"
      placeholder={HeadlinesListShape} label="headlines" role="status" className="headlines-state" text="Loading headlines…" />
  ) : (
    <>
      <header className="headlines-toolbar">
        <div>
          {/* Feed's own chips, kept as pressed buttons: the browser tests select them by that role and state. */}
          <div className="headlines-view-switcher" role="group" aria-label="Headline view">
            <Button bare aria-pressed={view === 'outlets'} className={`ds-touch-target${view === 'outlets' ? ' active' : ''}`} onClick={() => setView('outlets')}>Outlets</Button>
            <Button bare aria-pressed={view === 'briefing'} className={`ds-touch-target${view === 'briefing' ? ' active' : ''}`} onClick={() => setView('briefing')}>Briefing</Button>
          </div>
          {data && <span className="headlines-meta">{Object.keys(sources).length} sources{data.lastHarvest && ` · updated ${formatTime(data.lastHarvest)}`}</span>}
        </div>
        <Button variant="secondary" density="compact" className="headlines-harvest-btn" onClick={triggerHarvestAll} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh all'}</Button>
      </header>
      {error && !readFailed && (
        <Callout tone="danger" className="headlines-notice" action={(
          <Button variant="secondary" density="compact" disabled={loading} onClick={retry}>
            {failedHarvest === edition ? 'Reload stored edition' : 'Retry'}
          </Button>
        )}>{error}</Callout>
      )}
      {(partialHarvestMessage || configWarningMessage) && (
        <Callout tone="warning" role="status" className="headlines-notice">
          {partialHarvestMessage}{partialHarvestMessage && configWarningMessage && ' '}{configWarningMessage}
        </Callout>
      )}

      {readFailed ? (
        <ErrorState className="headlines-state" title={error} onRetry={retry} />
      ) : view === 'briefing' ? (
        <section className="headline-briefing" aria-label="Top stories">
          {briefingStories.map((story, index) => {
            const compared = story.coverage?.length > 1;
            const lead = index === 0;
            const coverageList = compared && <ul>{story.coverage.map(item => <li key={`${item.sourceId}:${item.id}`}><a href={webLink(item.url) ?? undefined} target="_blank" rel="noreferrer"><strong>{item.sourceLabel}:</strong> {decodeEntities(item.title)}</a></li>)}</ul>;
            const hasTimeline = story.timeline?.length > 1;
            return (
              <article className={`briefing-story ${lead ? 'briefing-story--lead' : ''}`} key={story.id}>
                <div className="briefing-story__main">
                  <div className="briefing-story__meta">
                    <div className="briefing-story__eyebrow">{!!previousVisit.current && new Date(story.publishedAt || 0).getTime() > new Date(previousVisit.current).getTime() && <span className="briefing-story__new">New · </span>}{story.sourceCount > 1 ? `${story.sourceCount} outlets` : story.leadSource}{story.publishedAt ? ` · ${formatTime(story.publishedAt)}` : ''}</div>
                    {story.coverage?.[0] && <HeadlineStateActions item={story.coverage[0]} onAction={updateHeadlineState} />}
                  </div>
                  <h2><a href={webLink(story.coverage?.[0]?.url) ?? undefined} target="_blank" rel="noreferrer">{decodeEntities(story.title)}</a></h2>
                  {story.excerpt && !repeatsTitle(story.excerpt, story.title) && <p>{decodeEntities(story.excerpt)}</p>}
                  {/* A one-outlet story has nothing to compare: the line above names the outlet and the headline is its link. */}
                  {((compared && !lead) || hasTimeline) && (
                    <div className="briefing-story__footer">
                      {compared && !lead && <details>
                        <summary>Compare coverage</summary>
                        {coverageList}
                      </details>}
                      {hasTimeline && <details className="briefing-story__timeline">
                        <summary>Story timeline</summary>
                        <ol>{story.timeline.map(item => <li key={`timeline:${item.sourceId}:${item.id}`}><time dateTime={item.publishedAt}>{formatTimelineTime(item.publishedAt)}</time><span className={`briefing-story__event briefing-story__event--${item.kind}`}>{item.kind}</span><a href={webLink(item.url) ?? undefined} target="_blank" rel="noreferrer">{item.sourceLabel}: {decodeEntities(item.title)}</a></li>)}</ol>
                      </details>}
                    </div>
                  )}
                </div>
                {compared && lead && <aside className="briefing-story__also" aria-label="Coverage of this story">
                  <h3>{story.coverage.length} outlets on this story</h3>
                  {coverageList}
                </aside>}
              </article>
            );
          })}
          {data && briefingStories.length === 0 && <StateMessage state="empty" className="headlines-state" title="No headlines are available for this edition." />}
        </section>
      ) : (
        <section className="headlines-matrix" aria-label="Outlet matrix">
          {cols.length > 1 && (
            <div className="matrix-cols" aria-hidden="true">
              {cols.map((label, c) => <span key={label} style={{ '--outlet-color': data?.col_colors?.[c] }}>{label}</span>)}
            </div>
          )}
          {cells.map((row, r) => (
            <div key={`${pageId}:${rows[r] ?? r}`} className={`matrix-band${r === 0 ? ' matrix-band--front' : ''}`}>
              {isNamedRow(rows[r]) && <h2 className="feed-visually-hidden">{rows[r]}</h2>}
              <div className="matrix-row">
                {row.map((cell, c) => <SourcePanel key={cell?.id || `empty-${r}-${c}`} source={cell} col={c} totalCols={cols.length} colLabel={cols[c]} editionHarvest={data?.lastHarvest} paywallProxy={data?.paywallProxy || null} onRefresh={refreshAfterHarvest} onStateAction={updateHeadlineState} colColors={data?.col_colors || null} />)}
              </div>
            </div>
          ))}
          {data && cells.length === 0 && <StateMessage state="empty" className="headlines-state" title="No outlets are set up for this edition." />}
        </section>
      )}
    </>
  );
  return (
    <section {...regionProps} key={pageId} aria-label="Headlines" className="headlines-view">
      {content}
    </section>
  );
}

// A word in the story's meta line: the shared plain button at the line's own size.
const WORD_ACTION = { variant: 'plain', density: 'inline', tone: 'muted', className: 'ds-touch-target' };

function HeadlineStateActions({ item, onAction }) {
  return (
    <div className="headline-state-actions" aria-label={`Actions for ${item.title}`}>
      <Button {...WORD_ACTION} aria-pressed={!!item.state?.isSaved} onClick={() => onAction(item, item.state?.isSaved ? 'unsave' : 'save')}>{item.state?.isSaved ? 'Saved' : 'Save'}</Button>
      <Button {...WORD_ACTION} onClick={() => onAction(item, item.state?.isArchived ? 'unarchive' : 'archive')}>{item.state?.isArchived ? 'Restore' : 'Archive'}</Button>
      <Button {...WORD_ACTION} onClick={() => onAction(item, item.state?.isRead ? 'unread' : 'read')}>{item.state?.isRead ? 'Mark unread' : 'Mark read'}</Button>
    </div>
  );
}

// A row named only by its number ("1", "2") carries no meaning worth a heading.
function isNamedRow(label) {
  return typeof label === 'string' && /[a-z]/i.test(label);
}

function formatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return date.toLocaleDateString();
}

function formatTimelineTime(iso) {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function HeadlinesListShape() {
  return <ListShape count={5} detail className="headline-briefing" />;
}
