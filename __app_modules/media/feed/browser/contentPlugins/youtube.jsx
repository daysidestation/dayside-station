import { cardExcerpt } from '../Scroll/cards/utils.js';

// =========================================================================
// Scroll Body (masonry card). Classes come from Scroll/cards/FeedCard.scss,
// which FeedCard imports.
// =========================================================================

export function YouTubeScrollBody({ item }) {
  const body = cardExcerpt(item.body, item.title);

  return (
    <>
      <h3 className="feed-card-title">{item.title}</h3>
      {body && <p className="feed-card-text feed-clamp-2">{body}</p>}
    </>
  );
}
