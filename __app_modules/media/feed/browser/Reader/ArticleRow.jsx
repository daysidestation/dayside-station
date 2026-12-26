import { useState, useRef, useEffect } from 'react';
import DOMPurify from 'dompurify';
import { formatAge, safeImage } from "../Scroll/cards/utils.js";
import { FeedVideo } from "../players/FeedPlayback.jsx";
import { useFeedPlayer } from "../players/FeedPlayerContext.jsx";
import { feedMedia, youtubeVideoId } from "../players/feedMedia.js";
import AnnotationPanel from "../Annotations/AnnotationPanel.jsx";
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
  const videoId = youtubeVideoId(article);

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
          {videoId ? (
            <>
              <ReaderYouTubePlayer key={videoId} article={article} />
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

function ReaderYouTubePlayer({ article }) {
  const { activeMedia, play } = useFeedPlayer();
  const { contentId } = feedMedia(article);
  const active = activeMedia?.contentId === contentId;
  // Expanding a row starts its video once. A metadata refresh or another
  // player taking over must never restart an already expanded row.
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current && !active) play(article, contentId);
    opened.current = true;
  }, [active, article, contentId, play]);

  return active ? <FeedVideo active /> : (
    <Button onClick={() => play(article, contentId)}>Play video</Button>
  );
}
