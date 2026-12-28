import { useState, useRef, useEffect, useMemo } from 'react';
import DOMPurify from 'dompurify';
import { formatAge, safeImage } from "../Scroll/cards/utils.js";
import ReaderYouTubePlayer from './ReaderYouTubePlayer.jsx';
import { youtubeVideoId } from "../players/feedMedia.js";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import OfflineEditionButton from "../offline/OfflineEditionButton.jsx";
import { webLink } from "../../shared/webLink.mjs";
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';

/**
 * Single article row with collapsed/expanded accordion states.
 * @param {Object} props
 * @param {Object} props.article - article object from /reader/stream
 * @param {Function} props.onMarkRead - (article) => void
 */
export default function ArticleRow({ article, history = false, isLead = false, isNew = false, initiallyExpanded = false, onMarkRead, onCollapse, onStateAction, onOfflineRemoved }) {
  // Feed links are other people's data: only an absolute http(s) URL is linked.
  const sourceLink = webLink(article.link);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const rowRef = useRef(null);
  const [playOnOpen, setPlayOnOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const videoId = youtubeVideoId(article);
  const recover = expanded && history && !videoId && !article.content?.trim();
  const result = recover && detail?.id === article.id ? detail : null;
  const loading = recover && !result;
  const publishedDate = article.published ? new Date(article.published) : null;
  const hasPublishedDate = Number.isFinite(publishedDate?.getTime());
  const isRead = article.state?.isRead ?? article.isRead;

  useEffect(() => {
    if (!recover) return;
    const controller = new AbortController();
    const { signal } = controller;
    const id = article.id;
    const slug = btoa(String.fromCharCode(...new TextEncoder().encode(id)))
      .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    DaysideAPI(`/api/v1/feed/items/${slug}`, {}, 'GET', { signal })
      .then(data => {
        if (signal.aborted) return;
        const html = data.sections?.find(section => section.type === 'article')?.data?.html;
        setDetail({ id, html });
      })
      .catch(() => { if (!signal.aborted) setDetail({ id, failed: true }); });
    return () => controller.abort();
  }, [article.id, recover, attempt]);

  const handleExpand = (event) => {
    // A double click would immediately dismiss a newly read daily pick.
    if (event.detail > 1) return;
    if (!expanded) {
      setPlayOnOpen(true);
      setExpanded(true);
      if (!isRead) {
        onMarkRead(article);
      }
    } else {
      setExpanded(false);
      setDetail(null);
      onCollapse?.(article, event.currentTarget);
    }
  };

  const formatTime = () => {
    if (!hasPublishedDate) return '';
    const d = publishedDate;
    const now = new Date();
    const diffMs = now - d;
    if (diffMs < 0) return formatAge(d);
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}h ago`;
    // Older than a day: the date alone. The time of day is in the open article.
    if (d.getFullYear() === now.getFullYear()) {
      return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const author = article.author !== article.feedTitle && article.author;
  const cleanPreview = useMemo(() => articleLead(article, expanded), [article, expanded]);
  const faviconUrl = safeImage(article.iconUrl);
  const html = useMemo(() => expanded && DOMPurify.sanitize(result?.html || article.content || '', {
    USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button'], FORBID_ATTR: ['style'],
  }), [expanded, result?.html, article.content]);
  const downloadable = !loading && !result?.failed && (cleanPreview || (html && plainText(html)));
  const offlineDetail = html ? { sections: [{ type: 'article', data: { html } }] } : null;

  const dateLabel = hasPublishedDate && (expanded
    ? publishedDate.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : formatTime());
  const rowLabel = [article.feedTitle, article.title, isRead ? 'Read' : 'Unread',
    isLead ? 'Today’s lead' : isNew && 'New', !expanded && cleanPreview, dateLabel].filter(Boolean).join(', ');

  return (
    <div ref={rowRef} className={`article-row ${expanded ? 'expanded' : ''} ${isRead ? 'read' : 'unread'}`}>
      <Button bare className="article-row-header" aria-label={rowLabel} title={expanded ? 'Collapse article' : undefined}
        onClick={handleExpand} aria-expanded={expanded} aria-controls={`article-${encodeURIComponent(article.id)}`}>
        {faviconUrl
          ? <img className="article-favicon" src={faviconUrl} alt="" width="16" height="16" />
          : <span className="article-favicon-slot" aria-hidden="true" />}
        {article.feedTitle && (
          <span className="article-feed-name">{article.feedTitle}</span>
        )}
        <span className="article-headline">
          <span className="article-title">{article.title}</span>
          {isLead && <span className="article-lead-marker">Today’s lead</span>}
          {!isLead && isNew && <span className="article-new-marker">New</span>}
          {!expanded && cleanPreview && (
            <span className="article-preview">{cleanPreview}</span>
          )}
        </span>
        {dateLabel && <span className="article-time">{dateLabel}</span>}
      </Button>

      {expanded && (
        <div className="article-expanded" id={`article-${encodeURIComponent(article.id)}`}>
          {author && <div className="article-meta">{author}</div>}
          {videoId && <ReaderYouTubePlayer key={videoId} article={article} playOnOpen={playOnOpen} />}
          {html ? <div className="article-content" dangerouslySetInnerHTML={{ __html: html }} />
            : cleanPreview && <p className="article-content">{cleanPreview}</p>}
          {loading && <div role="status" className="article-meta">Loading article…</div>}
          {result?.failed ? (
            <div role="alert" className="article-retry">
              Couldn’t load the article.
              <Button variant="plain" tone="inherit" onClick={() => {
                setDetail(null);
                setAttempt(current => current + 1);
              }}>Retry</Button>
            </div>
          ) : !loading && !html && !videoId && !cleanPreview && !sourceLink && <p>No article text is available.</p>}
          {sourceLink && (
            <div className="article-footer">
              <a className="article-source-link" href={sourceLink} target="_blank" rel="noopener noreferrer">
                {videoId ? 'Open on YouTube' : 'Open original'} <UiIcon name="external" size={14} />
              </a>
            </div>
          )}
          <div className="article-state-actions">
            <Button variant="plain" density="inline" tone="inherit" className="ds-touch-target" aria-pressed={!!article.state?.isSaved} onClick={() => onStateAction?.(article, article.state?.isSaved ? 'unsave' : 'save')}>{article.state?.isSaved ? 'Saved' : 'Save'}</Button>
            <Button variant="plain" density="inline" tone="inherit" className="ds-touch-target" onClick={() => onStateAction?.(article, article.state?.isArchived ? 'unarchive' : 'archive')}>{article.state?.isArchived ? 'Restore' : 'Archive'}</Button>
            <Button variant="plain" density="inline" tone="inherit" className="ds-touch-target" onClick={() => onStateAction?.(article, isRead ? 'unread' : 'read')}>{isRead ? 'Mark unread' : 'Mark read'}</Button>
            <OfflineEditionButton canDownload={!!downloadable} detail={offlineDetail} variant="plain" density="inline" tone="inherit" className="ds-touch-target" item={article} onRemoved={() => {
              const row = rowRef.current;
              const activeElement = row?.ownerDocument?.activeElement;
              onOfflineRemoved?.(article.id, Boolean(row && activeElement && row.contains(activeElement)));
            }} />
          </div>
        </div>
      )}
    </div>
  );
}

// Extract text in an inert template. Feed markup never enters a live row.
function plainText(value) {
  if (!/[<&]/.test(value)) return value;
  const template = document.createElement('template');
  template.innerHTML = value;
  template.content.querySelectorAll('style, script').forEach(node => node.remove());
  return template.content.textContent.trim();
}

function articleLead(article, expanded) {
  const fields = expanded
    ? [article.body, article.summary, article.preview]
    : [article.preview, article.summary, article.body, article.content];
  for (const value of fields) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const text = plainText(value).replace(/\s+/g, ' ').trim();
    if (text) return expanded ? text : text.slice(0, 200);
  }
  return '';
}
