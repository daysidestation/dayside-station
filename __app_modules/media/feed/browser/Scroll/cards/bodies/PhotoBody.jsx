import { formatPhotoDate } from "../utils.js";

export default function PhotoBody({ item }) {
  const photoDate = formatPhotoDate(item.meta?.originalDate);
  const heading = item.title || item.body || item.meta?.location || null;
  const desc = item.subtitle || photoDate;

  return (
    <>
      <h3 className="feed-card-title feed-clamp-2">{heading}</h3>
      {desc && <p className="feed-card-text">{desc}</p>}
    </>
  );
}
