import DefaultBody from "./DefaultBody.jsx";

export default function RedditBody({ item }) {
  return (
    <>
      <DefaultBody item={item} />
      {(item.meta?.score != null || item.meta?.numComments != null) && (
        <div className="feed-card-row feed-card-row--wide feed-card-row--below feed-card-meta">
          {item.meta?.score != null && (
            <span>{item.meta.score.toLocaleString()} pts</span>
          )}
          {item.meta?.numComments != null && (
            <span>{item.meta.numComments} comments</span>
          )}
        </div>
      )}
    </>
  );
}
