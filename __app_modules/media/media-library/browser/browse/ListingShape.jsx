// browse/ListingShape.jsx
// A page of rows before its rows are known, drawn with the classes the rows,
// the letters and the look themselves have (BrowseView, LetterIndex, BrowseLook).
import React from 'react';
import { Stack, Text } from '@mantine/core';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { LETTERS_WORD } from "./LetterIndex.jsx";
import { CoverArtSet } from "../shared/CoverArtSet.jsx";
import { CoverArtShape } from "../shared/CoverArt.jsx";

// A library's page opens with its most recent arrivals: one row of covers (the ones past the
// row's end are not drawn: Browse.scss), or this many names.
export const RECENT_COVERS = 14;
export const RECENT_ROWS = 6;
const COVERS = 28;
const ROWS = 12;
const LETTERS = 27;
const NAME_WIDTHS = ['12em', '9em', '14em', '10em', '7em', '13em'];

/** One item's row. `about`: what it is about, which a large row says on lines of its own. */
function ItemRowShape({ at, numbered = false, about = false }) {
  return (
    <li className={`browse-row result-row browse-row--item${numbered ? ' browse-row--numbered' : ''}`}>
      <span className="result-row-main">
        {numbered
          ? <span className="media-result-thumb media-result-thumb--icon"><span className="browse-row-number"><SkeletonText width="2ch" /></span></span>
          : <CoverArtShape />}
        <span className="media-result-text">
          <span className="media-result-title"><SkeletonText width={NAME_WIDTHS[at % NAME_WIDTHS.length]} /></span>
          <span className="media-result-subtitle">
            <span className="browse-row-facts"><SkeletonText width={numbered ? '4ch' : '9em'} /></span>
            {about && <span className="browse-row-about"><SkeletonText width="95%" /><SkeletonText width="60%" /></span>}
          </span>
        </span>
      </span>
    </li>
  );
}

/** Rows in the list's one frame. `few`: a handful, each larger. `lettered`: a letter's heading leads. */
export function RowsShape({ count = ROWS, frame = null, few = false, numbered = false, down = false, lettered = false }) {
  return (
    <CoverArtSet as="ul" items={[]} frame={frame} aria-hidden="true"
      className={`browse-list browse-list--items${few ? ' browse-list--few' : ' browse-list--plain'}${numbered ? ' browse-list--numbered' : ''}${down ? ' browse-list--down' : ''}`}
      style={down ? { '--browse-list-rows': Math.ceil(count / 2) } : undefined}>
      {lettered && <li className="browse-letter"><div className="browse-letter__name"><SkeletonText width="1ch" /></div></li>}
      {Array.from({ length: count }, (_, at) => <ItemRowShape key={at} at={at} numbered={numbered} about={few} />)}
    </CoverArtSet>
  );
}

/** A grid of covers in their frame, or a list of names in columns. */
function CoversShape({ covers = null, count = covers ? COVERS : ROWS * 2, lettered = false }) {
  return (
    <div className="browse-covers" aria-hidden="true">
      <CoverArtSet as="ul" items={[]} frame={covers} className={`browse-list ${covers ? 'browse-list--covers' : 'browse-list--items browse-list--columns'}`}>
        {lettered && <li className="browse-letter"><div className="browse-letter__name"><SkeletonText width="1ch" /></div></li>}
        {Array.from({ length: count }, (_, at) => <ItemRowShape key={at} at={at} />)}
      </CoverArtSet>
    </div>
  );
}

export const RecentShape = ({ covers }) => <CoversShape covers={covers} count={covers ? RECENT_COVERS : RECENT_ROWS} />;

/** The jump index before the library's letters are known. */
export function LettersShape({ form }) {
  if (form === 'sheet') return <span className="browse-letters-open" aria-hidden="true"><SkeletonText width={`${LETTERS_WORD.length}ch`} /></span>;
  return (
    <div className={`browse-letters browse-letters--${form}`} aria-hidden="true">
      {Array.from({ length: LETTERS }, (_, at) => <span key={at} className="browse-letters__letter"><Skeleton height=".75rem" width=".75rem" radius="sm" /></span>)}
    </div>
  );
}

function LookShape({ frame }) {
  return (
    <div className="browse-look">
      <CoverArtShape alone frame={frame} className="browse-look__art" />
      <div className="browse-look__head">
        <span className="browse-look__title"><SkeletonText width="9em" /></span>
        <span className="browse-look__facts"><SkeletonText width="12em" /></span>
      </div>
    </div>
  );
}

/**
 * @param {object} props
 * @param {'tall'|'square'|null} [props.frame]  the frame of its covers, where its kind says it
 * @param {'tall'|'square'|'landscape'|null} [props.covers]  a grid of covers, in this frame
 * @param {boolean} [props.columns]   a list of names in columns
 * @param {boolean} [props.library]   a whole library: its latest arrivals, then all of it
 * @param {string|null} [props.all]   the heading over the rows, where the page has one
 * @param {boolean} [props.indexed]   it has a jump index
 * @param {boolean} [props.wide]      a second column looks at one row
 * @param {'few'|'numbered'|null} [props.rows]  a show's seasons; an album's tracks
 */
export function ListingShape({ frame = null, library = false, all = null, indexed = false, wide = false, rows = null, covers = null, columns = false }) {
  const whole = Boolean(covers || columns);
  const list = whole ? <CoversShape covers={covers} lettered={library && indexed} /> : <RowsShape frame={frame} few={rows === 'few'} numbered={rows === 'numbered'} down={rows === 'numbered'} lettered={library && indexed} count={rows === 'few' ? 3 : ROWS} />;
  const under = all === null ? list : (
    <div className="browse-all">
      <div className="browse-section-head">
        <Text component="div" className="browse-section-title">{all}</Text>
        {indexed && !wide && <LettersShape form="sheet" />}
      </div>
      {list}
    </div>
  );
  const listing = library ? (
    <>
      <div className="browse-recent">
        <div>
          <Text component="div" className="browse-section-title">Recently added</Text>
          <RecentShape covers={covers} />
        </div>
      </div>
      {under}
    </>
  ) : under;
  if (!wide || rows || (whole && !indexed)) return <Stack gap="md" aria-hidden="true">{listing}</Stack>;
  return (
    <div className={`browse-listing${indexed ? ' browse-listing--indexed' : ''}${whole ? ' browse-listing--whole' : ''}`} aria-hidden="true">
      <div className="browse-listing__rows">{listing}</div>
      {indexed && <LettersShape form="column" />}
      {!whole && <LookShape frame={frame ?? 'square'} />}
    </div>
  );
}

export default ListingShape;
