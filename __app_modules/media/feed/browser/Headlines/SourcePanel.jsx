import { useState, useRef } from 'react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { useFocusAfterRemoval, useFocusRegion } from "../../../../../frontend/src/lib/ui/useRetryRegion.js";
import "./Headlines.scss";
import { webLink } from "../../shared/webLink.mjs";
import { safeImage } from "../Scroll/cards/utils.js";
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';

// Default neutral color palette (used if no col_colors in config)
const DEFAULT_COL_COLOR = 'hsl(220, 15%, 35%)'; // data-color: neutral column header default
const DEFAULT_COL_COLORS = Array.from({ length: 5 }, () => DEFAULT_COL_COLOR);
const log = getLogger().child({ app: 'feed', module: 'headline-source' });

// An icon in a one-line row: the shared plain button at the row's own height.
const GLYPH_ACTION = { variant: 'plain', density: 'inline', tone: 'muted', wrapLabel: false };

// A source whose last harvest trails the edition by this much is shown as stale.
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export function SourcePanel({ source, col, totalCols, colLabel, editionHarvest, paywallProxy, onRefresh, onStateAction, colColors }) {
  const [refreshing, setRefreshing] = useState(false);
  const [faviconError, setFaviconError] = useState(false);
  const [activePreview, setActivePreview] = useState(null);
  const [refreshError, setRefreshError] = useState(false);
  const imgRef = useRef(null);
  const { regionProps, focus } = useFocusRegion(refreshing);
  const focusHandlers = useFocusAfterRemoval(focus);

  if (!source) return <div className="source-cell source-cell--empty" />;

  const feedUrl = source.url || (source.urls && source.urls[0]) || '';
  const siteUrl = source.siteUrl || ('https://' + extractDomain(feedUrl));
  const faviconUrl = `/api/v1/feed/icon?url=${encodeURIComponent(siteUrl)}`;
  const items = (source.items || []).filter(item => !item.state?.isArchived);
  const colors = colColors || DEFAULT_COL_COLORS;
  const headerColor = colors[col] || colors[Math.floor(totalCols / 2)];
  const isPaywalled = source.paywall && paywallProxy;
  // An aggregator feed appends " - Publisher" to every title; the masthead already says it.
  const aggregated = /(^|\.)news\.google\.com$/.test(extractDomain(feedUrl));
  const cleanTitle = title => smartQuotes(decodeEntities(aggregated ? stripPublisher(title) : title));
  const harvestedAt = source.lastHarvest ? new Date(source.lastHarvest).getTime() : null;
  const editionAt = editionHarvest ? new Date(editionHarvest).getTime() : Date.now();
  const stale = harvestedAt !== null && editionAt - harvestedAt > STALE_AFTER_MS;

  const handleRefresh = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (refreshError) focus();
    setRefreshing(true);
    setRefreshError(false);
    try {
      const result = await DaysideAPI(`/api/v1/feed/headlines/harvest/${source.id}`, {}, 'POST');
      if (result?.error === true) {
        log.warn('headline.source.refresh_failed', { sourceId: source.id, itemCount: result.items ?? 0 });
        setRefreshError(true);
        if (Number(result.items) > 0) await onRefresh();
        return;
      }
      await onRefresh();
    } catch (err) {
      log.warn('headline.source.refresh_failed', { sourceId: source.id, error: err.message });
      setRefreshError(true);
    } finally {
      setRefreshing(false);
    }
  };

  const handleFaviconError = () => setFaviconError(true);

  return (
    <div {...regionProps} {...focusHandlers} role="region" aria-label={`Headlines from ${source.label}`} className={`source-cell${stale ? ' source-cell--stale' : ''}`} style={{ '--outlet-color': headerColor }}>
      <div className="source-cell-header">
        {!faviconError && (
          <img
            ref={imgRef}
            className="source-favicon"
            src={faviconUrl}
            alt=""
            width={14}
            height={14}
            onError={handleFaviconError}
          />
        )}
        <a className="source-label" href={webLink(siteUrl) ?? undefined} target="_blank" rel="noopener noreferrer">{source.label}</a>
        {colLabel && <span className="source-col-label">{colLabel}</span>}
        {stale && <span className="source-stale" title={`Last updated ${new Date(source.lastHarvest).toLocaleString()}`}>Stale · {formatDay(source.lastHarvest)}</span>}
        <Button {...GLYPH_ACTION}
          className="source-refresh-btn ds-touch-target"
          onClick={handleRefresh}
          busy={refreshing}
          title={source.lastHarvest ? `Refresh this source (updated ${formatTime(source.lastHarvest)})` : 'Refresh this source'}
          aria-label={`Refresh ${source.label}`}
        >
          <UiIcon name="refresh" size={14} />
        </Button>
      </div>
      {items.length > 0 && (
        <ul className="source-headlines">
          {items.map((item, i) => {
            const previewId = item.id || i;
            const link = stripTracking((item.link || '').trim());
            // http(s) only: a feed link is other people's data. No href = plain text.
            const href = webLink(isPaywalled ? paywallProxy + link : link) ?? undefined;
            const title = cleanTitle(item.title);
            const desc = item.desc && !repeatsTitle(item.desc, item.title) ? smartQuotes(decodeEntities(item.desc)) : null;
            const showPreview = (event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.classList.toggle('source-headline--tooltip-below', rect.top < 250);
              setActivePreview(previewId);
            };
            return (
              <li key={item.stateKey || item.id || href || i} className={`source-headline${i === 0 ? ' source-headline--lead' : ''}${item.state?.isRead ? ' source-headline--read' : ''}`}
                onMouseEnter={showPreview}
                onMouseLeave={() => setActivePreview(null)}
                onFocus={showPreview}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || activePreview !== previewId) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setActivePreview(null);
                }}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setActivePreview(null);
                }}
              >
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-description={desc || undefined}
                >
                  {title}
                </a>
                <div className="headline-quick-actions">
                  <Button {...GLYPH_ACTION} aria-label={`${item.state?.isSaved ? 'Unsave' : 'Save'} ${item.title}`} aria-pressed={!!item.state?.isSaved} onClick={() => onStateAction?.(item, item.state?.isSaved ? 'unsave' : 'save')}><UiIcon name={item.state?.isSaved ? 'starFilled' : 'star'} size={13} /></Button>
                  <Button {...GLYPH_ACTION} aria-label={`Archive ${item.title}`} onClick={() => onStateAction?.(item, 'archive')}><UiIcon name="archive" size={13} /></Button>
                  <Button {...GLYPH_ACTION} aria-label={`Mark ${item.state?.isRead ? 'unread' : 'read'}: ${item.title}`} onClick={() => onStateAction?.(item, item.state?.isRead ? 'unread' : 'read')}><UiIcon name={item.state?.isRead ? 'circle' : 'circleFilled'} size={11} /></Button>
                </div>
                {activePreview === previewId && <div className="headline-tooltip" aria-hidden="true">
                  <div className="headline-tooltip-header">
                    {!faviconError && <img className="headline-tooltip-icon" src={faviconUrl} alt="" width={12} height={12} />}
                    <span className="headline-tooltip-source">{source.label}</span>
                  </div>
                  {safeImage(item.image) && <img className="headline-tooltip-image" src={safeImage(item.image)} alt="" loading="lazy" decoding="async" />}
                  <div className="headline-tooltip-title">{title}</div>
                  {desc && <div className="headline-tooltip-desc">{desc}</div>}
                </div>}
              </li>
            );
          })}
        </ul>
      )}
      {refreshError && <div className="source-refresh-error" role="alert"><span>Refresh failed for {source.label}.</span> <Button variant="secondary" density="compact" aria-label={`Try again: refresh ${source.label}`} disabled={refreshing} onClick={handleRefresh}>Try again</Button></div>}
    </div>
  );
}

const TRACKING_PARAMS = /^(utm_\w+|fbclid|gclid|mc_[ce]id|msclkid|ncid|ocid|_ga)$/i;

function stripTracking(url) {
  try {
    const u = new URL(url);
    const keysToDelete = [...u.searchParams.keys()].filter(k => TRACKING_PARAMS.test(k));
    keysToDelete.forEach(k => u.searchParams.delete(k));
    return u.toString();
  } catch {
    return url;
  }
}

function extractDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url?.replace(/https?:\/\//, '').split('/')[0] || '';
  }
}

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const diffMin = Math.floor((now - d) / 60000);
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return d.toLocaleDateString();
}

function formatDay(iso) {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d' };

// Feeds sometimes escape a title twice, which leaves "&mdash;" on screen. The result is
// rendered as text, never as markup.
export function decodeEntities(text) {
  if (!text || !text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] !== '#') return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

export function stripPublisher(title) {
  return title ? title.replace(/\s+[-\u2013\u2014|]\s+[^-\u2013\u2014|]{2,40}$/, '') : title;
}

// True when a description only says the title again (aggregator feeds do this).
export function repeatsTitle(desc, title) {
  const bare = value => (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const d = bare(desc);
  const t = bare(title);
  return !d || d === t || (t.length > 12 && d.startsWith(bare(stripPublisher(title))) && d.length <= t.length + 4);
}

function smartQuotes(text) {
  if (!text) return text;
  return text
    .replace(/(\s|^)"(\S)/g, '$1\u201c$2')   // opening double
    .replace(/"/g, '\u201d')                    // closing double
    .replace(/(\s|^)'(\S)/g, '$1\u2018$2')    // opening single
    .replace(/'/g, '\u2019')                    // closing single / apostrophe
    .replace(/\.\.\./g, '\u2026')              // ellipsis
    .replace(/--/g, '\u2014');                  // em dash
}
