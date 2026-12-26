// With an item's details (2026-12-25): its facts as label and value pairs
// (a table beside the words for a single item, pairs under the words for a
// collection), and beside the words, for a collection, its first rows, each a
// link to its own page, with "See all" for the rest. Reading the rows is a GET of the collection's Browse page, kept
// like the index counts (shelfSummaries.js); nothing is played.
import React, { useId, useState } from 'react';
import { Text } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconChevronUp } from '@tabler/icons-react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { PlainButton } from "../shared/PlainButton.jsx";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import { resultSubtitle } from "../search/resultPresentation.js";
import { browseListUrl } from "./browsePath.js";
import { episodeSubtitle, pathFor } from "./browseHeaderModel.js";
import { useShelfRows } from "./shelfSummaries.js";
import { briefFacts, contentsHeading, detailFacts } from "./detailFacts.js";
import { sourceIconFor } from "./sourceIcons.jsx";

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

/** A collection's first rows. `onOpen(row)` opens one; `onOpenAll()` opens the collection's page. */
export function DetailContents({ item, contentId, onOpen, onOpenAll }) {
  const { items, total } = useShelfRows(contentId ? browseListUrl(pathFor(contentId), { modifiers: { expand: true }, take: 50 }) : null);
  if (!items?.length) return null;
  const rows = items.slice(0, SHOWN);
  const rowSubtitle = (row) => (String(row.type ?? row.metadata?.type) === 'episode' ? episodeSubtitle(row) : resultSubtitle(row, { context: false }));
  return (
    <section className="detail-contents" data-testid="detail-contents" aria-label={contentsHeading(item, items)}>
      <div className="detail-contents__head">
        <Text component="h2" className="detail-contents__title">{contentsHeading(item, items)}</Text>
        {total > rows.length && (
          <PlainButton className="detail-contents__all" data-testid="detail-contents-all" onClick={onOpenAll}>
            See all {total}
          </PlainButton>
        )}
      </div>
      <ul className="detail-contents__list">
        {rows.map((row) => {
          const id = row.id ?? row.itemId;
          const subtitle = rowSubtitle(row);
          return (
            <li key={id}>
              <PlainButton className="detail-contents__row" data-testid={`detail-contents-row-${id}`} onClick={() => onOpen({ ...row, id })}>
                {row.thumbnail
                  ? <img className="detail-contents__art" src={normalizeImageUrl(row.thumbnail)} alt="" />
                  : <span className="detail-contents__art detail-contents__art--icon" aria-hidden="true">{sourceIconFor(row)}</span>}
                <span className="detail-contents__text">
                  <span className="detail-contents__name">{row.title}</span>
                  {subtitle && <span className="detail-contents__sub">{subtitle}</span>}
                </span>
                {isContainer(row) && <IconChevronRight size={16} aria-hidden className="detail-contents__chevron" />}
              </PlainButton>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
