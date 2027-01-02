// browse/BrowseLook.jsx
// A wide listing's second column: a look at the row the pointer or the
// keyboard is on (else the first row in view). Its picture at a size worth
// looking at, its name, its facts, what it is about, and one link to its own
// page. A row that is a text to sing or read (a hymn) shows its first verse
// in place of a picture every row shares. The list beside it stays a list of
// names; nothing here plays.
import React from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { IconChevronRight } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { SkeletonText, dataOutcome } from '@/lib/ui';
import { WaitSlot } from "../shared/waits.jsx";
import { CoverArt } from "../shared/CoverArt.jsx";
import { useContentInfo } from "./useContentInfo.js";

// A verse is shown to this many lines.
const VERSE_LINES = 8;

/** The first verse of a text's info, as lines; null when it has none. */
export function firstVerse(info) {
  const verse = info?.metadata?.verses?.[0];
  if (!Array.isArray(verse)) return null;
  const lines = verse.filter((line) => typeof line === 'string' && line.trim());
  return lines.length ? lines.slice(0, VERSE_LINES) : null;
}

/** A verse before it is known. */
function VerseShape() {
  return <div className="browse-look__verse" aria-hidden="true">{['15em', '13em', '15em', '12em'].map((width, at) => <SkeletonText key={at} width={width} />)}</div>;
}

/** The few labelled facts a row carries beyond its line: `[label, value]` pairs. */
export function lookDetails(row) {
  return [
    ['Year', row?.year ?? row?.metadata?.year],
    ['Studio', row?.studio ?? row?.metadata?.studio],
  ].filter(([, value]) => value != null && String(value).trim() !== '').map(([label, value]) => [label, String(value)]);
}

/**
 * @param {object} props
 * @param {object} props.row      the listed item
 * @param {string} props.title    its name as the row shows it
 * @param {React.ReactNode} props.facts  the row's own facts line
 * @param {string|null} [props.place]  where it sits in its list ("Track 2 of 19")
 * @param {string|null} [props.about]  what it is about
 * @param {boolean} [props.container]  it opens as a page of its own rows
 * @param {boolean} [props.shared]     its picture is the one every row (and the header) has
 * @param {React.ComponentType} [props.Icon]   the icon of its kind, shown until its picture arrives, or where it will not load
 * @param {() => void} props.onOpen
 */
export function BrowseLook({ row, title, facts, place = null, about = null, container = false, shared = false, Icon = null, onOpen }) {
  // Only a text has more to read than its row; wait for the pointer to rest before asking.
  const id = row?.metadata?.textKind ? String(row.id ?? row.itemId ?? '') : null;
  const [settledId] = useDebouncedValue(id, 150);
  const { info, error, reload } = useContentInfo(settledId && settledId === id ? settledId : null);
  // The answer to this row's own request, whatever id it carries: a text answers under its own.
  const known = id && settledId === id && info;
  const verse = known ? firstVerse(info) : null;
  const details = lookDetails(row);
  return (
    <aside className="browse-look" aria-label={`About ${title}`} data-testid="browse-look">
      {row?.thumbnail && !shared && <CoverArt alone item={row} icon={Icon} iconSize={40} className="browse-look__art" testId="browse-look-art" />}
      <div className="browse-look__head">
        {place && <p className="browse-look__place">{place}</p>}
        <h2 className="browse-look__title" data-testid="browse-look-title">{title}</h2>
        {facts && <p className="browse-look__facts">{facts}</p>}
      </div>
      {about && <p className="browse-look__about">{about}</p>}
      {id && (
        <WaitSlot componentId="BrowseLook" regionId="Verse" name="the first verse" of={id} error={error} placeholder={VerseShape} onRetry={reload}
          outcome={dataOutcome({ data: known ? verse ?? [] : null, error: settledId === id ? error : null, isEmpty: (lines) => lines.length === 0 })}>
          <p className="browse-look__verse" data-testid="browse-look-verse">
            {verse?.map((line, at) => <span key={at}>{line}</span>)}
          </p>
        </WaitSlot>
      )}
      {details.length > 0 && (
        <dl className="browse-look__details">
          {details.map(([label, value]) => (
            <div key={label} className="browse-look__detail"><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      )}
      <PlainButton className="browse-look__open" data-testid="browse-look-open" onClick={onOpen}>
        {container ? 'Open' : 'Open details'}<IconChevronRight size={16} aria-hidden />
      </PlainButton>
    </aside>
  );
}

export default BrowseLook;
