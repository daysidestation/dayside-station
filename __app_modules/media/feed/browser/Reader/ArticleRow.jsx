import { useState, useRef, useEffect, useCallback } from 'react';
import DOMPurify from 'dompurify';
import { formatAge, safeImage } from "../Scroll/cards/utils.js";
import FeedPlayer from "../players/FeedPlayer.jsx";
import { useFeedPlayer } from "../players/FeedPlayerContext.jsx";
import { inlineYouTubeDetailPath, useInlineYouTubeDetail } from "../players/useInlineYouTubeDetail.js";
import AnnotationPanel from "../Annotations/AnnotationPanel.jsx";
import OfflineEditionButton from "../offline/OfflineEditionButton.jsx";
import FeedLoadingIndicator from "../FeedLoadingIndicator.jsx";
import { webLink } from "../../shared/webLink.mjs";
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';

/**
 * Single article row with collapsed/expanded accordion states.
 * @param {Object} props
 * @param {Object} props.article - article object from /reader/stream
 * @param {Function} props.onMarkRead - (article) => void
 */
export default function ArticleRow({ article, isNew = false, initiallyExpanded = false, onMarkRead, onCollapse, onStateAction, onOfflineRemoved }) {
  // Feed links are other people's data: only an absolute http(s) URL is linked.
  const sourceLink = webLink(article.link);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [fullHeight, setFullHeight] = useState(false);
  const contentRef = useRef(null);
  const rowRef = useRef(null);
  const readMoreOwnsFocus = useRef(false);
  const [overflows, setOverflows] = useState(false);
  const publishedDate = article.published ? new Date(article.published) : null;
  const hasPublishedDate = Number.isFinite(publishedDate?.getTime());
  const isRead = article.state?.isRead ?? article.isRead;

  useEffect(() => {
    const content = contentRef.current;
    if (!expanded || !content) {
      setOverflows(false);
      return;
    }

    const measureOverflow = () => {
      setOverflows(content.scrollHeight > content.clientHeight);
    };
    measureOverflow();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(content);
    return () => observer.disconnect();
  }, [article.content, article.preview, expanded]);

  useEffect(() => {
    if (!fullHeight || !readMoreOwnsFocus.current) return;
    readMoreOwnsFocus.current = false;
    contentRef.current?.focus({ preventScroll: true });
  }, [fullHeight]);

  const handleExpand = (event) => {
    if (!expanded) {
      setExpanded(true);
      if (!isRead) {
        onMarkRead(article);
      }
    } else {
      setExpanded(false);
      setFullHeight(false);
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

  const primaryTag = article.tags?.[0];
  // The row already names the source; the open article adds who, when and which folder.
  const metaParts = [
    article.author !== article.feedTitle && article.author,
    hasPublishedDate && publishedDate.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
    primaryTag,
  ].filter(Boolean);
  if (!metaParts.length && article.feedTitle) metaParts.push(article.feedTitle);
  const contentClassName = `article-content${fullHeight ? ' full' : ''}${overflows && !fullHeight ? ' capped' : ''}`;

  // Strip emojis from preview text; some sources send it with entities still encoded
  const cleanPreview = decodeEntities(article.preview || '').replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '').replace(/\s+/g, ' ').trim();

  const faviconUrl = safeImage(article.iconUrl);
  const videoId = article.contentType === 'youtube' && article.meta?.videoId;
  const detailPath = videoId && inlineYouTubeDetailPath(`youtube:${videoId}`, videoId);

  return (
    <div ref={rowRef} className={`article-row ${expanded ? 'expanded' : ''} ${isRead ? 'read' : 'unread'}`}>
      <Button bare className="article-row-header" onClick={handleExpand} aria-expanded={expanded} aria-controls={`article-${encodeURIComponent(article.id)}`}>
        {faviconUrl
          ? <img className="article-favicon" src={faviconUrl} alt="" width="16" height="16" />
          : <span className="article-favicon-slot" aria-hidden="true" />}
        {article.feedTitle && (
          <span className="article-feed-name">{article.feedTitle}<span className="article-feed-sep" aria-hidden="true"> &middot;</span></span>
        )}
        <span className="article-headline">
          <span className="article-title">{article.title}</span>
          <span className="feed-visually-hidden">{isRead ? 'Read' : 'Unread'}</span>
          {isNew && <span className="article-new-marker">New</span>}
          {!expanded && cleanPreview && (
            <span className="article-preview">{cleanPreview}</span>
          )}
        </span>
        {hasPublishedDate && <span className="article-time">{formatTime()}</span>}
      </Button>

      {expanded && (
        <div className="article-expanded" id={`article-${encodeURIComponent(article.id)}`}>
          <div className="article-byline">
            <div className="article-meta">{metaParts.join(' \u00b7 ')}</div>
            <div className="article-state-actions">
              <Button variant="plain" density="inline" tone="inherit" className="ds-touch-target" aria-pressed={!!article.state?.isSaved} onClick={() => onStateAction?.(article, article.state?.isSaved ? 'unsave' : 'save')}>{article.state?.isSaved ? 'Saved' : 'Save'}</Button>
              <Button variant="plain" density="inline" tone="inherit" className="ds-touch-target" onClick={() => onStateAction?.(article, article.state?.isArchived ? 'unarchive' : 'archive')}>{article.state?.isArchived ? 'Restore' : 'Archive'}</Button>
              <Button variant="plain" density="inline" tone="inherit" className="ds-touch-target" onClick={() => onStateAction?.(article, isRead ? 'unread' : 'read')}>{isRead ? 'Mark unread' : 'Mark read'}</Button>
              <OfflineEditionButton variant="plain" density="inline" tone="inherit" className="ds-touch-target" item={article} onRemoved={() => {
                const row = rowRef.current;
                const activeElement = row?.ownerDocument?.activeElement;
                onOfflineRemoved?.(article.id, Boolean(row && activeElement && row.contains(activeElement)));
              }} />
            </div>
          </div>
          {detailPath ? (
            <>
              <ReaderYouTubePlayer key={detailPath} article={article} detailPath={detailPath} />
              {article.preview && (
                <p className="article-content">{decodeEntities(article.preview)}</p>
              )}
              {sourceLink && (
                <div className="article-footer">
                  <a
                    className="article-source-link"
                    href={sourceLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                  >
                    Open on YouTube <UiIcon name="external" size={14} />
                  </a>
                </div>
              )}
            </>
          ) : (
            <>
              {article.content ? <div
                  ref={contentRef}
                  tabIndex={-1}
                  className={contentClassName}
                  dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(article.content) }}
                /> : <p ref={contentRef} tabIndex={-1} className={contentClassName}>{article.preview || 'No article text is available.'}</p>}
              {((overflows && !fullHeight) || sourceLink) && (
                <div className="article-footer">
                  {overflows && !fullHeight && (
                    <Button variant="secondary" density="compact" tone="inherit" className="article-readmore" onClick={(e) => {
                      e.stopPropagation();
                      readMoreOwnsFocus.current = document.activeElement === e.currentTarget;
                      setFullHeight(true);
                    }}>
                      Read more
                    </Button>
                  )}
                  {sourceLink && (
                    <a
                      className="article-source-link"
                      href={sourceLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      Open original <UiIcon name="external" size={14} />
                    </a>
                  )}
                </div>
              )}
            </>
          )}
          <AnnotationPanel item={article} />
        </div>
      )}
    </div>
  );
}

/** Decode HTML entities in plain text. The parsed document is inert: nothing in it runs or loads. */
function decodeEntities(text) {
  if (!/&[a-z#0-9]+;/i.test(text) || typeof DOMParser === 'undefined') return text;
  return new DOMParser().parseFromString(text, 'text/html').documentElement.textContent || '';
}

function ReaderYouTubePlayer({ article, detailPath }) {
  const { play } = useFeedPlayer();
  const { playerData, loading } = useInlineYouTubeDetail(detailPath);
  const [useEmbed, setUseEmbed] = useState(false);
  const articleRef = useRef(article);
  articleRef.current = article;

  // Notify FeedPlayerContext when native playback resolves (preemption system)
  useEffect(() => {
    if (playerData) {
      const current = articleRef.current;
      play({ ...current, id: `youtube:${current.meta.videoId}` });
    }
  }, [play, playerData]);

  const handleStreamError = useCallback(() => {
    setUseEmbed(true);
  }, []);

  const isPortrait = article.meta?.imageWidth && article.meta?.imageHeight && article.meta.imageHeight > article.meta.imageWidth;

  const wrapperStyle = isPortrait ? {
    paddingBottom: 0,
    aspectRatio: `${article.meta.imageWidth} / ${article.meta.imageHeight}`,
    maxHeight: '80vh',
    width: '100%',
  } : undefined;

  // Loading — don't show iframe yet
  if (loading) {
    return (
      <div style={isPortrait ? { maxWidth: '360px' } : undefined}>
        <div className="youtube-embed-wrapper" style={wrapperStyle}>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--feed-ink)' }}>
            <FeedLoadingIndicator label="Loading video…" />
          </div>
        </div>
      </div>
    );
  }

  // Native playback via Piped
  if (playerData && !useEmbed && (playerData.videoUrl || playerData.url)) {
    const ar = (article.meta?.imageWidth && article.meta?.imageHeight)
      ? `${article.meta.imageWidth} / ${article.meta.imageHeight}`
      : '16 / 9';
    return (
      <div style={isPortrait ? { maxWidth: '360px' } : undefined}>
        <FeedPlayer
          playerData={playerData}
          onError={handleStreamError}
          aspectRatio={ar}
        />
      </div>
    );
  }

  // Embed fallback
  return (
    <div style={isPortrait ? { maxWidth: '360px' } : undefined}>
      <div className="youtube-embed-wrapper" style={wrapperStyle}>
        <iframe
          src={`https://www.youtube.com/embed/${article.meta.videoId}?rel=0`}
          title={article.title}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
          className="youtube-embed"
        />
      </div>
    </div>
  );
}
