import { normalizeImageUrl } from '../../../../frontend/src/lib/api.mjs';

/** Small pictures of the pages around the open ones, from the document's own activity. The open ones are marked. */
export function NearbyPages({ pages, progress }) {
  const last = progress?.to ?? progress?.current;
  return (
    <ol className="companion-pages" aria-label="Pages">
      {pages.map(({ page, picture }) => (
        <li key={page} aria-current={page >= progress?.current && page <= last ? 'page' : undefined}>
          <img src={normalizeImageUrl(picture)} alt="" onError={({ currentTarget }) => { currentTarget.style.visibility = 'hidden'; }} />
          <span>{page}</span>
        </li>
      ))}
    </ol>
  );
}
