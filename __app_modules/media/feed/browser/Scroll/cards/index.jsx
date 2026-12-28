import FeedCard from "./FeedCard.jsx";

export function renderFeedCard(item, colors = {}, options = {}) {
  return <FeedCard key={item.id} item={item} colors={colors} {...options} />;
}

export default {};
