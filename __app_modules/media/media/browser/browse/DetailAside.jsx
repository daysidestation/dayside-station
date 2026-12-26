// Beside an item's details (2026-12-25): its facts as a short table, and for a
// collection its first rows, each a link to its own page, with "See all" for
// the rest. Reading the rows is a GET of the collection's Browse page, kept
// like the index counts (shelfSummaries.js); nothing is played.
import React from 'react';
import { Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { PlainButton } from "../shared/PlainButton.jsx";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import { resultSubtitle } from "../search/resultPresentation.js";
import { browseListUrl } from "./browsePath.js";
import { episodeSubtitle, pathFor } from "./browseHeaderModel.js";
import { useShelfRows } from "./shelfSummaries.js";
import { contentsHeading, detailFacts } from "./detailFacts.js";
import { sourceIconFor } from "./sourceIcons.jsx";

const SHOWN = 5;

/** Label and value rows: "Audio — Français 5.1, English commentary". */
export function DetailFacts({ item }) {
  const facts = detailFacts(item);
  if (!facts.length) return null;
  return (
    <dl className="detail-facts-table" data-testid="detail-facts-table">
      {facts.map((fact) => (
        <React.Fragment key={fact.key}>
          <dt>{fact.label}</dt>
          <dd data-testid={`detail-fact-${fact.key}`}>{fact.value}</dd>
        </React.Fragment>
      ))}
    </dl>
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
