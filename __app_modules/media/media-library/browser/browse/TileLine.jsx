// browse/TileLine.jsx
// One start-page section as a short list (media-app.md, "Layout rules that
// follow": no endless sideways rows, size follows importance). The section's
// first item is its lead (HomeTile `lead`), the rest are rows under it; the
// list shows at most `limit` items and the heading then offers "See all (k)",
// k being the items left out, which opens the section whole (the
// `home-section` view, TileGrid below). Nothing scrolls sideways and no item
// is ever cut at an edge: the items past the limit are hidden, never clipped.
// The rows are one set of covers (shared/ArtCollection.jsx) with one frame; the
// lead's cover stands apart from it in its own shape.
import React, { useEffect, useRef } from 'react';
import { Title } from '@mantine/core';
import { IconChevronLeft } from '@tabler/icons-react';
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import mediaLog from "../logging/mediaLog.js";

/**
 * Pure: how many of `total` items a section shows under `limit`.
 * At least one when there is any.
 * @param {number} total
 * @param {number|null} [limit]
 */
export function shownCount(total, limit = null) {
  if (total <= 0) return 0;
  if (!Number.isFinite(limit) || limit === null) return total;
  return Math.min(total, Math.max(1, Math.floor(limit)));
}

const isLead = (tile) => tile?.props?.layout === 'lead';
const itemsOf = (tiles) => tiles.map((tile) => tile?.props?.item ?? null);

/**
 * @param {Object} props
 * @param {string} props.id - section id (test ids, logs)
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode[]} props.tiles - one node per item, in order
 * @param {number|null} [props.limit] - the most items shown here (null = all)
 * @param {(hidden: number) => void} [props.onSeeAll] - opens the section whole
 * @param {React.ReactNode} [props.action] - a control at the heading's right (e.g. Surprise me)
 * @param {2|3} [props.level] - heading level (3 inside another section)
 */
export function TileLine({ id, title, tiles, limit = null, onSeeAll = null, action = null, level = 2 }) {
  const total = tiles.length;
  const shown = shownCount(total, limit);
  const hidden = total - shown;
  const loggedRef = useRef(null);
  useEffect(() => {
    const key = `${shown}/${total}`;
    if (loggedRef.current === key) return;
    loggedRef.current = key;
    mediaLog.homeLineFit({ section: id, shown, total });
  }, [id, shown, total]);
  const titleId = `home-line-${id}-title`;
  const from = isLead(tiles[0]) ? 1 : 0;
  const cell = (tile, index) => (
    <div key={tile?.key ?? index} className="home-line-cell" hidden={index >= shown || undefined}>{tile}</div>
  );
  return (
    <section className={`home-row home-row--${id}`} data-testid={`home-row-${id}`} aria-labelledby={titleId}>
      <div className="home-row-head">
        <Title order={level} className={`home-row-title${level === 3 ? ' home-row-title--sub' : ''}`} id={titleId}>{title}</Title>
        <div className="home-row-head-actions">
          {action}
          {hidden > 0 && onSeeAll && (
            <PlainButton className="home-link home-see-all" data-testid={`home-see-all-${id}`}
              onClick={() => { mediaLog.homeSeeAll({ section: id, shown, hidden }); onSeeAll(hidden); }}>
              See all ({hidden})
            </PlainButton>
          )}
        </div>
      </div>
      <div className="home-line" data-testid={`home-line-${id}`} data-shown={shown}>
        {from === 1 && cell(tiles[0], 0)}
        {total > from && (
          <ArtCollection className="home-line-rows" items={itemsOf(tiles.slice(from, shown))}>
            {tiles.slice(from).map((tile, i) => cell(tile, i + from))}
          </ArtCollection>
        )}
      </div>
    </section>
  );
}

/**
 * A section opened whole (See all): its lead at the start, every other item
 * as a row beside it (under it on a phone), no limit.
 * @param {Object} props
 * @param {string} props.id
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode[]} props.tiles - the lead first
 * @param {() => void} [props.onBack] - back to the start page
 * @param {React.ReactNode} [props.action] - a control at the heading's right
 * @param {React.ReactNode} [props.empty] - what the page says when it holds nothing
 * @param {(string|null)[]|null} [props.labels] - a group name per tile (the lead's is unused): the rows are headed by
 *   each new name ("Today", "Yesterday")
 */
export function TileGrid({ id, title, tiles, onBack = null, backTo = null, action = null, empty = null, labels = null }) {
  const [lead, ...rest] = tiles;
  const rows = [];
  rest.forEach((tile, i) => {
    const label = labels?.[i + 1] ?? null;
    if (label && (i === 0 || label !== labels[i])) {
      rows.push(<h2 key={`label-${label}`} className="home-group-label" data-testid={`home-grid-${id}-label`}>{label}</h2>);
    }
    rows.push(tile);
  });
  return (
    <section className={`home-row home-row--${id} home-row--grid`} data-testid={`home-grid-${id}`} aria-label={typeof title === 'string' ? title : undefined}>
      {onBack && (
        <PlainButton className="home-link home-back" data-testid="home-section-back" onClick={onBack}>
          <IconChevronLeft size={16} aria-hidden />
          {backTo}
        </PlainButton>
      )}
      <div className="home-row-head">
        <Title order={1} className="home-row-title home-row-title--page">
          {title}
          {tiles.length > 1 && <span className="home-row-count" aria-label={`${tiles.length} items`}>{tiles.length}</span>}
        </Title>
        <div className="home-row-head-actions">{action}</div>
      </div>
      {tiles.length === 0 ? empty : (
        <div className={`home-grid${rest.length ? '' : ' home-grid--single'}`}>
          <div className="home-grid-lead">{lead}</div>
          {rest.length > 0 && <ArtCollection className="home-grid-rows" items={itemsOf(rest)}>{rows}</ArtCollection>}
        </div>
      )}
    </section>
  );
}

export default TileLine;
