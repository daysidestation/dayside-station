export default function GratitudeBody({ item }) {
  const items = item.meta?.items;

  // Bundled card: show up to 3 items with avatars
  if (items && items.length > 0) {
    return (
      <div className="feed-card-row feed-card-row--stack">
        {items.map((entry, i) => (
          <div key={i} className="feed-card-row">
            {entry.userId && (
              <img
                src={`/api/v1/static/img/users/${entry.userId}`}
                alt=""
                className="feed-card-avatar"
                onError={(e) => { e.target.style.display = 'none'; }}
              />
            )}
            <p className="feed-card-text feed-card-text--voice feed-card-text--gratitude">{entry.text}</p>
            {entry.displayName && <span className="feed-card-meta feed-card-meta--faint feed-card-meta--end">{entry.displayName}</span>}
          </div>
        ))}
      </div>
    );
  }

  // Fallback: single item (legacy shape)
  return <p className="feed-card-text feed-card-text--voice feed-card-text--gratitude">{item.body || item.title}</p>;
}
