export default function ReadalongBody({ item }) {
  const heading = item.body || item.meta?.subtitle || '';
  const reference = item.title || '';
  const firstLine = item.meta?.firstLine || '';
  const preview = firstLine ? `${reference}\u2014${firstLine}\u2026` : reference;

  return (
    <>
      <h3 className="feed-card-title feed-clamp-2">{heading}</h3>
      {preview && <p className="feed-card-text feed-clamp-2">{preview}</p>}
    </>
  );
}
