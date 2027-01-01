import React, { useState, useEffect, useMemo } from 'react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import MenuGridSkeleton from './MenuGridSkeleton.jsx';
import { DaysideAPI, normalizeImageUrl } from '@/lib/api.mjs';
import { sizedPlexImage } from '@/lib/plexImage.js';

// A grid tile in CSS px (FitnessMenu.scss: 12rem columns, 1 / 1.5). Posters
// are asked for at this size: the originals run to 1125px wide, and the garage
// display's GPU scales that far down with visible stair-steps on lettering.
const POSTER_BOX = [210, 315];
import { presentedMedia } from '@shared-contracts/media/itemMedia.mjs';
import { bareContentId } from "../lib/contentRef.js";
import FitnessModuleMenu from "./FitnessModuleMenu.jsx";
import { FitnessNotSetUp, isFitnessNotSetUp } from "./FitnessNotSetUp.jsx";
import "./FitnessMenu.scss";

/**
 * Extract plex ID from item's action objects (play, queue, list)
 * This is the canonical way to get the plex ID - not from top-level item.plex
 * @param {Object} item - List item with action objects
 * @returns {string|null} The plex ID or null
 */
const getPlexId = (item) => {
  return item?.play?.plex || item?.queue?.plex || item?.list?.plex || null;
};

/**
 * Get a unique identifier for an item (plex ID or fallback to id)
 * @param {Object} item - List item
 * @returns {string|null}
 */
const getItemKey = (item) => {
  return getPlexId(item) || item?.id || null;
};

const idsOf = (selection) => (Array.isArray(selection) ? selection : [selection]).map(String);

/**
 * The menu entry somebody chose. A group can hold the same collections as the
 * entries beside it, so an entry with exactly these comes before one that
 * merely includes them.
 */
export function findCollection(collections, selection) {
  const wanted = idsOf(selection);
  const same = (ids) => ids.length === wanted.length && ids.every((id) => wanted.includes(id));
  return collections.find(({ id }) => same(idsOf(id)))
    ?? collections.find(({ id }) => idsOf(id).some((one) => wanted.includes(one)));
}

const FitnessMenu = ({ deniedShows, activeCollection, onContentSelect, setFitnessPlayQueue }) => {
  const [attempt, setAttempt] = useState(0);
  const [fitnessConfig, setFitnessConfig] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let active = true;
    DaysideAPI('/api/v1/fitness').then(response => {
      if (active) setFitnessConfig(response?.fitness ?? response ?? {});
    }).catch(err => { if (active) setError(err); });
    return () => { active = false; };
  }, [attempt]);

  const collectionsFromConfig = useMemo(() => {
    if (!fitnessConfig) return [];
    const contentConfig = fitnessConfig.content || fitnessConfig.plex || {};
    const navItems = contentConfig.nav_items || [];
    
    // Convert nav_items back to collection-like objects for internal use
    return navItems
      .filter(item => ['collection', 'plex_collection', 'collection_group', 'plex_collection_group', 'module_menu'].includes(item.type))
      .map(item => {
        if (item.type === 'collection' || item.type === 'plex_collection') {
          return { id: item.target.collection_id, name: item.name, icon: item.icon };
        } else if (item.type === 'collection_group' || item.type === 'plex_collection_group') {
          return { id: item.target.collection_ids, name: item.name, icon: item.icon };
        } else if (item.type === 'module_menu') {
          return { id: item.target.menu_id, name: item.name, icon: item.icon };
        }
        return null;
      })
      .filter(Boolean);
  }, [fitnessConfig]);

  const activeAppMenu = useMemo(() => {
    const cc = fitnessConfig?.content || fitnessConfig?.plex;
    if (!cc?.app_menus) return null;
    return cc.app_menus.find(m => String(m.id) === String(activeCollection));
  }, [fitnessConfig, activeCollection]);

  const selected = findCollection(collectionsFromConfig, activeCollection) ?? collectionsFromConfig[0];
  const ids = selected ? idsOf(Array.isArray(selected.id) || !Array.isArray(activeCollection) ? selected.id : activeCollection) : [];
  return (
    <DataSlot componentId="FitnessMenu" regionId="configuration" name="fitness menu"
      className="fitness-menu-slot" placeholder={MenuGridSkeleton}
      outcome={dataOutcome({ data: fitnessConfig, error })}
      refused={isFitnessNotSetUp(error) ? <FitnessNotSetUp /> : null}
      onRetry={() => { setError(null); setAttempt(n => n + 1); }}>
      {activeAppMenu ? (
        <FitnessModuleMenu
          activeModuleMenuId={activeAppMenu.id}
          onModuleSelect={(moduleId, manifest) => onContentSelect?.('module', { id: moduleId, ...manifest })}
          onBack={() => {}}
        />
      ) : (
        <CollectionGrid key={JSON.stringify(ids)} ids={ids} selectedCollection={selected} deniedShows={deniedShows}
          onContentSelect={onContentSelect} setFitnessPlayQueue={setFitnessPlayQueue} />
      )}
    </DataSlot>
  );
};

// A collection group can partially succeed. Keep the successful tiles in order
// while retrying only missing members, and retire every read on selection change.
function CollectionGrid({ ids, selectedCollection, deniedShows, onContentSelect, setFitnessPlayQueue }) {
  const [loadedImages, setLoadedImages] = useState({});
  const [pending, setPending] = useState(() => [...new Set(ids)]);
  const [{ answered, menuItems }, setAnswers] = useState(() => ({ answered: new Set(), menuItems: [] }));
  useEffect(() => {
    if (!pending.length) return;
    let active = true;
    Promise.allSettled(pending.map(id => DaysideAPI('/api/v1/fitness/menu/' + encodeURIComponent(id))))
      .then(results => {
        if (!active) return;
        setAnswers(previous => {
          const answered = new Set(previous.answered);
          const known = new Set(previous.menuItems.map(getItemKey));
          const added = [];
          results.forEach((result, i) => {
            if (result.status !== 'fulfilled') return;
            answered.add(pending[i]);
            const items = result.value?.items;
            if (!Array.isArray(items)) return;
            for (const item of items) {
              const key = getItemKey(item);
              if (key == null || known.has(key)) continue;
              known.add(key);
              added.push(item);
            }
          });
          // Sort each successful batch once. Recovery must not move existing tiles.
          added.sort((a, b) => Number(b.sourceType === 'playlist') - Number(a.sourceType === 'playlist')
            || (b.rating || 0) - (a.rating || 0));
          return { answered, menuItems: [...previous.menuItems, ...added] };
        });
        setPending([]);
      });
    return () => { active = false; };
  }, [pending]);
  const missing = ids.filter(id => !answered.has(id));
  const failed = !pending.length && missing.length > 0;
  // Scroll helpers: find nearest scrollable container and ensure element is fully visible
  const getScrollParent = (el, axis = 'y') => {
    if (!el) return null;
    let parent = el.parentElement;
    while (parent) {
      if (axis === 'y') {
        if (parent.scrollHeight > parent.clientHeight) return parent;
      } else {
        if (parent.scrollWidth > parent.clientWidth) return parent;
      }
      parent = parent.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  };

  const isFullyInView = (el, container, margin = 24, axis = 'y') => {
    if (!el || !container) return true;
    const er = el.getBoundingClientRect();
    const cr = container.getBoundingClientRect();
    if (axis === 'y') {
      return er.top >= cr.top + margin && er.bottom <= cr.bottom - margin;
    }
    return er.left >= cr.left + margin && er.right <= cr.right - margin;
  };

  const scrollIntoViewIfNeeded = (
    el,
    { axis = 'y', margin = 24, behavior = 'smooth', topAlignRatio = 0.10 } = {}
  ) => {
    const container = getScrollParent(el, axis);
    if (!container) return { didScroll: false };
    const fully = isFullyInView(el, container, margin, axis);
    // Detect "flush bottom" situation: item fully visible but its bottom is near the container's bottom
    // and there is still more content below to reveal.
    let flushBottom = false;
    if (axis === 'y' && fully) {
      const er = el.getBoundingClientRect();
      const cr = container.getBoundingClientRect();
      const moreBelow = (container.scrollTop + container.clientHeight) < (container.scrollHeight - 1);
      flushBottom = moreBelow && (er.bottom >= cr.bottom - margin);
      if (!flushBottom) return { didScroll: false, container }; // normal fully-visible case
    } else if (fully) {
      return { didScroll: false, container };
    }
    const er = el.getBoundingClientRect();
    const cr = container.getBoundingClientRect();

    if (axis === 'y') {
      // Align element so its top sits below a margin (10% of container height by default)
      const containerHeight = container.clientHeight || (cr.height);
      const topMarginPx = Math.max(8, Math.round(containerHeight * topAlignRatio));
      // Element top position inside scroll context
      const elementTopInScroll = container.scrollTop + (er.top - cr.top);
      let targetScrollTop = elementTopInScroll - topMarginPx;
      // If flushBottom, nudge downward by one third of container height to reveal more below while keeping element in view
      if (flushBottom) {
        targetScrollTop = Math.min(targetScrollTop + Math.round(containerHeight * 0.33), container.scrollHeight - container.clientHeight);
      }
      const maxScroll = container.scrollHeight - container.clientHeight;
      if (targetScrollTop < 0) targetScrollTop = 0;
      if (targetScrollTop > maxScroll) targetScrollTop = maxScroll;
      if (Math.abs(targetScrollTop - container.scrollTop) > 1) {
        container.scrollTo({ top: targetScrollTop, behavior });
        return { didScroll: true, container };
      }
    } else {
      // Horizontal minimal adjustment (no top alignment concept)
      const leftDelta = er.left - (cr.left + margin);
      const rightDelta = er.right - (cr.right - margin);
      let delta = 0;
      if (leftDelta < 0) delta = leftDelta; else if (rightDelta > 0) delta = rightDelta;
      if (delta !== 0) {
        container.scrollTo({ left: container.scrollLeft + delta, behavior });
        return { didScroll: true, container };
      }
    }
    return { didScroll: false, container };
  };

  const shows = menuItems.filter(item => {
    if (item.type && item.type !== 'show') return true;
    const id = bareContentId(item.contentId || item.plex || item.id);
    return !deniedShows?.has(id);
  });
  const collectionName = selectedCollection?.name || 'Fitness Shows';

  const handleShowClick = (e, show) => {
  // show selected (debug removed)
    // If card isn't fully visible, scroll it into view first and require a second tap
    const card = e.currentTarget;
    const { didScroll } = scrollIntoViewIfNeeded(card, { axis: 'y', margin: 24 });
    if (didScroll) return;
    
    if (onContentSelect) {
      onContentSelect(show.type || 'show', show);
    }
  };
  
  const normalizeResumeMeta = (media) => {
    const normalizeNumber = (value) => {
      if (typeof value === 'string') {
        const parsed = parseFloat(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return Number.isFinite(value) ? value : null;
    };
    const secondsCandidates = [media.watchSeconds, media.seconds, media.resumeSeconds];
    let resolvedSeconds = secondsCandidates.map(normalizeNumber).find((value) => Number.isFinite(value) && value > 0) || 0;
    const normalizedProgress = normalizeNumber(media.watchProgress);
    const normalizedDuration = normalizeNumber(media.duration);
    if (!resolvedSeconds && Number.isFinite(normalizedProgress) && Number.isFinite(normalizedDuration) && normalizedDuration > 0) {
      resolvedSeconds = (Math.max(0, Math.min(100, normalizedProgress)) / 100) * normalizedDuration;
    }
    return {
      seconds: resolvedSeconds,
      watchSeconds: resolvedSeconds || undefined,
      watchProgress: Number.isFinite(normalizedProgress) ? normalizedProgress : undefined
    };
  };

  const handleAddToQueue = (event, show) => {
    event.stopPropagation(); // Prevent triggering the show click
  // adding to queue (debug removed)
    // Ensure the whole card is visible before acting
    const card = event.currentTarget.closest('.show-card') || event.currentTarget;
    const { didScroll } = scrollIntoViewIfNeeded(card, { axis: 'y', margin: 24 });
    if (didScroll) return;
    if (setFitnessPlayQueue) {
      const resumeMeta = normalizeResumeMeta(show);
      const plexId = getPlexId(show);
      setFitnessPlayQueue(prevQueue => [...prevQueue, {
        id: getItemKey(show),
        contentId: plexId ? `plex:${plexId}` : (/^[a-z][a-z0-9-]*:/.test(String(show.id)) ? show.id : null),
        title: show.label,
        videoUrl: show.url || show.videoUrl,
        duration: show.duration,
        thumbId: show.thumbId,
        image: show.image,
        labels: show.labels,
        type: show.type || null,
        ...presentedMedia(show),
        ...resumeMeta
      }]);
    }
  };

  const known = !missing.length || shows.length > 0;
  return (
    <DataSlot componentId="FitnessMenu" regionId="shows" name="fitness shows" placeholder={MenuGridSkeleton}
      outcome={dataOutcome({ data: known ? shows : null, error: failed })}
      refreshing={known && pending.length > 0} refreshFailed={known && failed}
      onRetry={() => setPending([...new Set(missing)])}
      empty={<div className="fitness-menu"><div className="no-shows">
        <div className="no-shows-title">No shows found</div>
        <div className="no-shows-text">No shows available in the {collectionName} collection</div>
      </div></div>}>
      <div className="fitness-menu">
        <div className="fitness-grid">
          {shows.map((show, index) => (
              <div
                key={getItemKey(show) || index}
                className="show-card show-tile media-card"
                data-testid="show-card"
                data-show-id={getItemKey(show)}
                data-show-title={show.label}
                onPointerDown={(e) => handleShowClick(e, show)}
              >
                {/* The poster fades in over the title once it has loaded; until
                    then (and if it never does) the card reads as its name, not a
                    black box. */}
                {show.label && <div className="show-title" aria-hidden="true">{show.label}</div>}
                {show.image && (
                  <img
                    src={normalizeImageUrl(sizedPlexImage(show.image, ...POSTER_BOX))}
                    alt={show.label}
                    className={`show-image ${loadedImages[getItemKey(show)] ? 'loaded' : ''}`}
                    data-testid="show-poster"
                    onLoad={() => {
                      const key = getItemKey(show);
                      if (key !== undefined) {
                        setLoadedImages(prev => ({ ...prev, [key]: true }));
                      }
                    }}
                  />
                )}
                {setFitnessPlayQueue && (
                  <button
                    className="add-to-queue-btn"
                    onPointerDown={(e) => handleAddToQueue(e, show)}
                    title="Add to play queue"
                  >
                    +
                  </button>
                )}
              </div>
            ))}
        </div>
      </div>
    </DataSlot>
  );
}

export default FitnessMenu;
