import DefaultBody from "./DefaultBody.jsx";

export default function JournalBody({ item }) {
  const hasBody = item.body && item.body.trim();
  return (
    <>
      {item.title && <h3 className="feed-card-title feed-card-title--spaced">{item.title}</h3>}
      {hasBody ? (
        <p className="feed-card-text feed-card-text--voice">&ldquo;{item.body}&rdquo;</p>
      ) : (
        <DefaultBody item={item} />
      )}
      {item.meta?.senderName && (
        <div className="feed-card-row feed-card-row--end feed-card-row--below">
          {item.meta.senderId && (
            <img
              src={`/api/v1/static/img/users/${item.meta.senderId}`}
              alt=""
              className="feed-card-avatar feed-card-avatar--small"
              onError={(e) => { e.target.style.display = 'none'; }}
            />
          )}
          <span className="feed-card-meta feed-card-meta--faint">&mdash; {item.meta.senderName}</span>
        </div>
      )}
    </>
  );
}
