// browse/TileLine.jsx
// One start-page section as a short list (media-app.md, "Layout rules that
// follow": no endless sideways rows, size follows importance). The section's
// first item is its lead (HomeTile `lead`), the rest are rows under it; the
// list shows at most `limit` items and the heading then offers "See all (k)",
// k being the items left out, which opens the section whole
// (TileGrid below). Nothing scrolls sideways and no item
// is ever cut at an edge: the items past the limit are hidden, never clipped.
// The rows are one set of covers (shared/ArtCollection.jsx) with one frame; the
// lead's cover stands apart from it in its own shape.
import React, { useCallback, useEffect, useRef } from 'react';
import { Title } from '@mantine/core';
import { IconChevronLeft } from '@tabler/icons-react';
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { useEnded } from "../shared/waits.jsx";
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { TileShape } from "./HomeTile.jsx";
import { rememberSection, sectionShape } from "./sectionShapes.js";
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
const placesFor = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));
const itemsOf = (tiles) => tiles.map((tile) => tile?.props?.item ?? null);

const linesOf = (tile) => (Array.isArray(tile?.props?.meta) ? tile.props.meta.length : 1);

/** Keeps how the section was drawn, for the shape of the next visit. */
function useRememberSection(id, lead, rows) {
  const drawn = lead || rows.length > 0;
  useEffect(() => {
    if (drawn) rememberSection(id, { lead: lead?.props?.item ?? null, rows: itemsOf(rows), context: rows.some((tile) => Boolean(tile?.props?.context)), lines: Math.max(1, ...rows.map(linesOf)) });
  });
}

/**
 * @param {Object} props
 * @param {string} props.id - section id (test ids, logs)
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode[]} props.tiles - one node per item, in order
 * @param {number|null} [props.limit] - the most items shown here (null = all)
 * @param {(hidden: number) => void} [props.onSeeAll] - opens the section whole
 * @param {React.ReactNode} [props.action] - a control at the heading's right (e.g. Surprise me)
 * @param {string|null} [props.note] - a muted line under the heading: who chose these
 * @param {number} [props.waiting] - items still asked for: their places are kept after the rows, within `limit`
 */
export function TileLine({ id, title, tiles, limit = null, onSeeAll = null, action = null, note = null, waiting = 0 }) {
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
  const places = shownCount(total + waiting, limit) - shown;
  // With nothing named yet, the first place is the lead's.
  const leadWaits = total === 0 && places > 0;
  useRememberSection(id, from ? tiles[0] : null, tiles.slice(from, shown));
  const cell = (tile, index) => (
    <div key={tile?.key ?? index} className="home-line-cell" hidden={index >= shown || undefined}>{tile}</div>
  );
  return (
    <section className={`home-row home-row--${id}`} data-testid={`home-row-${id}`} aria-labelledby={titleId}>
      <div className="home-row-head">
        <Title order={2} className="home-row-title" id={titleId}>{title}</Title>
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
      {note && <p className="home-row-note">{note}</p>}
      <div className="home-line" data-testid={`home-line-${id}`} data-shown={shown} aria-busy={places > 0 || undefined}>
        {from === 1 && cell(tiles[0], 0)}
        {leadWaits && <div className="home-line-cell"><TileShape lead /></div>}
        {(total > from || places > (leadWaits ? 1 : 0)) && (
          <ArtCollection className="home-line-rows" items={itemsOf(tiles.slice(from, shown))}>
            {tiles.slice(from, shown).map((tile, i) => cell(tile, i + from))}
            {placesFor(places - (leadWaits ? 1 : 0), (i) => <div key={`place-${i}`} className="home-line-cell"><TileShape at={i} /></div>)}
            {tiles.slice(shown).map((tile, i) => cell(tile, i + shown))}
          </ArtCollection>
        )}
      </div>
    </section>
  );
}

/**
 * A section's items before they are known, as this browser last drew them; else
 * `lead` (the frame of its lead, null for none) and `rows` under it, each with `lines` under its name.
 */
export function TileLineShape({ id, lead = null, rows, lines = 1 }) {
  const shape = sectionShape(id, { lead, rows, frame: 'square', lines });
  return (
    <div className="home-line" aria-hidden="true">
      {shape.lead && <div className="home-line-cell"><TileShape lead frame={shape.lead} context={shape.context} lines={shape.lines} /></div>}
      <ArtCollection className="home-line-rows" items={[]} frame={shape.frame}>
        {Array.from({ length: shape.rows }, (_, i) => <div key={i} className="home-line-cell"><TileShape at={i} context={shape.context} lines={shape.lines} /></div>)}
      </ArtCollection>
    </div>
  );
}

// More rows than this are below any window.
const GRID_ROWS = 8;
/** An opened section's items before they are known. */
export function TileGridShape({ id }) {
  const shape = sectionShape(`${id}/all`, { lead: 'landscape', rows: 6, frame: 'square' });
  return (
    <div className={`home-grid${shape.rows ? '' : ' home-grid--single'}`} aria-hidden="true">
      <div className="home-grid-lead"><TileShape lead frame={shape.lead} context={shape.context} lines={shape.lines} /></div>
      <ArtCollection className="home-grid-rows" items={[]} frame={shape.frame}>
        {Array.from({ length: Math.min(GRID_ROWS, shape.rows) }, (_, i) => <TileShape key={i} at={i} context={shape.context} lines={shape.lines} />)}
      </ArtCollection>
    </div>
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
 * @param {number} [props.waiting] - items still asked for: their places are kept after the rows
 * @param {{name: string, outcome: string, onRetry: Function, refreshFailed?: boolean}} [props.slot] - how far its read is
 */
export function TileGrid({ id, title, tiles, onBack = null, backTo = null, action = null, empty = null, labels = null, waiting = 0, slot = { name: 'this section', outcome: tiles.length ? 'loaded' : 'empty' } }) {
  const [lead, ...rest] = tiles;
  useRememberSection(`${id}/all`, lead, rest);
  const Shape = useCallback(() => <TileGridShape id={id} />, [id]);
  const { outcome, retry } = useEnded(slot.outcome, slot.onRetry, { of: id });
  const rows = [];
  rest.forEach((tile, i) => {
    const label = labels?.[i + 1] ?? null;
    if (label && (i === 0 || label !== labels[i])) {
      rows.push(<h2 key={`label-${label}`} className="home-group-label" data-testid={`home-grid-${id}-label`}>{label}</h2>);
    }
    rows.push(tile);
  });
  // With nothing named yet, the first place is the lead's.
  rows.push(...placesFor(Math.max(0, lead ? waiting : waiting - 1), (i) => <TileShape key={`place-${i}`} at={i} />));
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
      <DataSlot componentId="TileLine.TileGrid" regionId="content" {...slot} outcome={outcome} onRetry={retry} placeholder={Shape} empty={empty} data-testid={`home-grid-${id}-${outcome}`}>
        <div className={`home-grid${rows.length ? '' : ' home-grid--single'}`} aria-busy={waiting > 0 || undefined}>
          <div className="home-grid-lead">{lead ?? (waiting > 0 ? <TileShape lead /> : null)}</div>
          {rows.length > 0 && <ArtCollection className="home-grid-rows" items={itemsOf(rest)}>{rows}</ArtCollection>}
        </div>
      </DataSlot>
    </section>
  );
}

export default TileLine;
