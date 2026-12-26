import FeedCard from "./FeedCard.jsx";

export function renderFeedCard(item, colors = {}, options = {}) {
  const { onPlay = null } = options;
  return <FeedCard key={item.id} item={item} colors={colors} onPlay={onPlay} />;
}

export default {};
