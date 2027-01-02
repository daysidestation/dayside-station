// With an item's details (2026-12-25): its facts as label and value pairs
// (a table beside the words for a single item, pairs under the words for a
// collection), and beside the words, for a collection, its first rows, each a
// link to its own page, with "See all" for the rest. Reading the rows is a GET of the collection's Browse page, kept
// like the index counts (shelfSummaries.js); nothing is played. An issue has the ones beside it in its series there.
import React, { useId, useState } from 'react';
import { Text } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconChevronUp } from '@tabler/icons-react';
import { CoverArtSet } from "../shared/CoverArtSet.jsx";
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { CoverArt, CoverArtShape } from "../shared/CoverArt.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import { resultSubtitle } from "../search/resultPresentation.js";
import { browseListUrl, siblingsUrl } from "./browsePath.js";
import { episodeSubtitle, pathFor } from "./browseHeaderModel.js";
import { useShelfRows } from "./shelfSummaries.js";
import { briefFacts, contentsHeading, detailFacts, nearestOthers } from "./detailFacts.js";
import { ReadSlot } from '../shared/ReadSlot.jsx';

const SHOWN = 5;

/**
 * Label and value pairs that wrap like words: "Audio Français 5.1, English
 * commentary". On a phone they fold into one line of the values that need no
 * label ("1080p · 9.1 out of 10 · TS Productions") with Details beside it;
 * wider, the pairs are always shown and there is no line (Browse.scss).
 * `table`: the facts have the column beside the words to themselves (a film,
 * a track): a heading, "Details", over a table of one fact a line.
 */
export function DetailFacts({ item, table = false }) {
  const facts = detailFacts(item);
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (!facts.length) return null;
  return (
    <div className={`detail-facts${table ? ' detail-facts--table' : ''}`} data-open={open || undefined}>
      {table && <Text component="h2" className="detail-contents__title detail-facts__title">Details</Text>}
      <PlainButton className="detail-facts__toggle" data-testid="detail-facts-toggle"
        aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        {open
          ? <span className="detail-facts__brief detail-facts__brief--open">{table ? 'Details' : ''}</span>
          : <span className="detail-facts__brief">{briefFacts(facts)}</span>}
        <span className="detail-facts__more">
          {open ? 'Less' : 'Details'}
          {open ? <IconChevronUp size={16} aria-hidden /> : <IconChevronDown size={16} aria-hidden />}
        </span>
      </PlainButton>
      <dl id={listId} className="detail-facts-table" data-testid="detail-facts-table">
        {facts.map((fact) => (
          <div key={fact.key} className="detail-fact">
            <dt>{fact.label}</dt>
            <dd data-testid={`detail-fact-${fact.key}`}>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The rows of a collection before they are read: its heading and as many rows as are shown. */
export function DetailContentsShape() {
  return (
    <div className="detail-contents" aria-hidden="true">
      <div className="detail-contents__head"><span className="detail-contents__title"><SkeletonText width="6em" /></span></div>
      <div className="detail-contents__list">
        {Array.from({ length: SHOWN }, (_, i) => (
          <div key={i} className="detail-contents__row">
            <CoverArtShape />
            <span className="detail-contents__text">
              <span className="detail-contents__name"><SkeletonText width="70%" /></span>
              <span className="detail-contents__sub"><SkeletonText width="40%" /></span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A collection's first rows, in all four outcomes. `onOpen(row)` opens one; `onOpenAll()` opens the collection's page. */
export function DetailContents({ item, contentId, onOpen, onOpenAll }) {
  const { data, items, total, settled, error, refusal, reload } = useShelfRows(contentId ? browseListUrl(pathFor(contentId), { modifiers: { expand: true }, take: 50 }) : null);
  return (
    <ReadSlot componentId="DetailAside.DetailContents" regionId="DetailContents" name="what is in it" refusal={refusal} data-testid="detail-contents-slot" placeholder={DetailContentsShape} onRetry={reload}
      outcome={dataOutcome({ data, loading: !settled, error, isEmpty: (found) => !found.items?.length })}>
      {items?.length > 0 && <ContentsRows heading={contentsHeading(item, items)} items={items} total={total} onOpen={onOpen} onOpenAll={onOpenAll} />}
    </ReadSlot>
  );
}

/** The series a thing to read is in: `{ contentId, title }`, or null. */
export function seriesOf(item) {
  const node = item?.relations?.tree?.find((one) => one.role === 'parent' && one.kind === 'series');
  return node?.id && node.title ? { contentId: node.id, title: node.title } : null;
}

/** The issues beside this one in its series. A series of one has none to show. */
export function OtherIssues({ item, contentId, onOpen, onOpenAll }) {
  const { data, items, total, settled, error, refusal, reload } = useShelfRows(siblingsUrl(contentId));
  const others = nearestOthers(items, contentId, SHOWN);
  return (
    <ReadSlot componentId="DetailAside.OtherIssues" regionId="DetailContents" name="the rest of its series" refusal={refusal} data-testid="detail-others-slot" placeholder={DetailContentsShape} onRetry={reload}
      outcome={dataOutcome({ data, loading: !settled, error, isEmpty: () => !others.length })}>
      <ContentsRows heading={`Other ${item.terms?.units ?? 'issues'} of ${seriesOf(item).title}`} items={others} total={total} frame="tall" named onOpen={onOpen} onOpenAll={onOpenAll} />
    </ReadSlot>
  );
}

/** `named`: the heading has said what each row is, so a row is its name alone. */
function ContentsRows({ heading, items, total, frame = null, named = false, onOpen, onOpenAll }) {
  const rows = items.slice(0, SHOWN);
  const rowSubtitle = (row) => (String(row.type ?? row.metadata?.type) === 'episode' ? episodeSubtitle(row) : resultSubtitle(row, { context: false }));
  return (
    <section className="detail-contents" data-testid="detail-contents" aria-label={heading}>
      <div className="detail-contents__head">
        <Text component="h2" className="detail-contents__title">{heading}</Text>
        {total > rows.length && (
          <PlainButton className="detail-contents__all" data-testid="detail-contents-all" onClick={onOpenAll}>
            See all {total}
          </PlainButton>
        )}
      </div>
      <CoverArtSet as="ul" className="detail-contents__list" items={rows} frame={frame}>
        {rows.map((row) => {
          const id = row.id ?? row.itemId;
          const subtitle = named ? null : rowSubtitle(row);
          return (
            <li key={id}>
              <PlainButton className="detail-contents__row" data-testid={`detail-contents-row-${id}`} onClick={() => onOpen({ ...row, id })}>
                <CoverArt item={{ ...row, id }} iconSize={22} />
                <span className="detail-contents__text">
                  <span className="detail-contents__name" title={row.title}>{row.title}</span>
                  {subtitle && <span className="detail-contents__sub">{subtitle}</span>}
                </span>
                {isContainer(row) && <IconChevronRight size={16} aria-hidden className="detail-contents__chevron" />}
              </PlainButton>
            </li>
          );
        })}
      </CoverArtSet>
    </section>
  );
}
