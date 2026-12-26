import { cardExcerpt } from "../utils.js";

export default function DefaultBody({ item }) {
  const excerpt = cardExcerpt(item.body, item.title);
  return (
    <>
      <h3 className="feed-card-title feed-clamp-2">{item.title}</h3>
      {excerpt && <p className="feed-card-text feed-clamp-3">{excerpt}</p>}
    </>
  );
}
