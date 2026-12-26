export default function MediaBody({ item }) {
  const subtitle = item.body || null;
  const label = item.meta?.sourceName || item.source || 'Media';
  const isAudio = item.meta?.playable && !item.meta?.youtubeId;
  const duration = item.meta?.duration;

  const formatDuration = (seconds) => {
    if (!seconds || !Number.isFinite(seconds)) return null;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m} min`;
  };

  return (
    <>
      <div className="feed-card-row feed-card-row--top">
        {isAudio && (
          <svg width="14" height="14" viewBox="0 0 24 24" className="feed-card-glyph feed-card-glyph--audio" aria-hidden="true">
            <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
          </svg>
        )}
        <span className="feed-card-tag feed-card-tag--media">{label}</span>
        {duration && <span className="feed-card-meta feed-card-meta--end">{formatDuration(duration)}</span>}
      </div>
      <h3 className="feed-card-title">{item.title}</h3>
      {subtitle && <p className="feed-card-text">{subtitle}</p>}
    </>
  );
}
