export default function EbookBody({ item }) {
  const author = item.meta?.author;
  const bookTitle = item.meta?.bookTitle;

  return (
    <>
      <h3 className="feed-card-title feed-clamp-2">{item.title}</h3>
      {(author || bookTitle) && (
        <p className="feed-card-text feed-card-text--byline feed-clamp-1">
          {[author, bookTitle].filter(Boolean).join(' \u2014 ')}
        </p>
      )}
      {item.body && <p className="feed-card-text feed-card-text--mid feed-clamp-3">{item.body}</p>}
    </>
  );
}
