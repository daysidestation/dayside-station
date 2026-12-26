import { formatGoodreadsReadAt } from '../../../../shared/goodreadsDate.mjs';
import { formatGoodreadsRating } from '../../../../shared/goodreadsRating.mjs';

export default function GoodreadsBody({ item }) {
  const author = item.meta?.author || item.body || '';
  const rating = formatGoodreadsRating(item.meta?.rating);
  const readAt = item.meta?.readAt;

  const readDate = formatGoodreadsReadAt(readAt) || null;

  return (
    <>
      {author && <p className="feed-card-text feed-card-text--lead">{author}</p>}
      <div className="feed-card-row feed-card-row--below">
        {rating && <span role="img" aria-label={rating.label} className="feed-card-stars">{rating.stars}</span>}
        {readDate && <span className="feed-card-meta feed-card-meta--faint">Read {readDate}</span>}
      </div>
      {item.meta?.review && (
        <p className="feed-card-text feed-card-text--quote feed-clamp-8">
          &ldquo;{item.meta.review}&rdquo;
        </p>
      )}
    </>
  );
}
