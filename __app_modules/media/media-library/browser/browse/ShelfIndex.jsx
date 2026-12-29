// The pieces of a Browse index page (shelfModel.js): libraries laid out by
// kind, the line on the root that leads to the other sources, and those
// sources' own page: a table by what they are for, ending with the names of
// the ones that have nothing to show.
import React from 'react';
import { Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { groupColumns } from "./shelfModel.js";

/**
 * Libraries under a heading per kind ("Films", "Series", "Audio"). One group
 * has no heading. Each kind's lead library is its first row, shown larger
 * (`renderRow(row, { lead })`). The kinds are dealt into two columns
 * (shelfModel.groupColumns), side by side on a wide screen and one after the
 * other below that.
 */
export function LibraryGroups({ groups, renderRow }) {
  return (
    <div className="browse-groups browse-groups--libraries" data-testid="browse-groups">
      {groupColumns(groups).map((column) => (
        <div key={column[0].key} className="browse-column">
          {column.map((group) => (
            <section key={group.key} className="browse-group" aria-label={group.label ?? undefined} data-testid={`browse-group-${group.key}`}>
              {group.label && <Text component="h3" className="browse-group-title">{group.label}</Text>}
              <ul className="browse-list browse-group-list">
                {group.items.map((row) => renderRow(row, { lead: row === group.lead }))}
              </ul>
            </section>
          ))}
        </div>
      ))}
    </div>
  );
}

/** What Back returns focus to after the other sources' page. */
export const OTHER_SOURCES_FOCUS_ID = 'other-sources';

/**
 * The root's last line: "Other sources", then the names of those known to
 * hold something. It is a link to their page.
 */
export function OtherSourcesLink({ names, onOpen }) {
  return (
    <section className="browse-sources-link" aria-label="Other sources" data-testid="browse-sources">
      <Text component="h2" className="browse-sources-heading">
        <PlainButton className="browse-sources__toggle" data-testid="browse-sources-open" data-browse-focus-id={OTHER_SOURCES_FOCUS_ID} onClick={onOpen}>
          <span className="browse-sources-title">Other sources</span>
          {names.length > 0 && <span className="browse-sources__names">{names.join(', ')}</span>}
          <IconChevronRight size={16} aria-hidden />
        </PlainButton>
      </Text>
    </section>
  );
}

/**
 * Sources by what they are for (`groups`, shelfModel.groupSources): one
 * table, a band per use. A source is a row from `renderRow(row, { tag: 'div' })`:
 * its name, its count, its first titles. A source small enough to list whole
 * (`wholeOf(row)`: `[{ item, name }]`, shelfModel.wholeShelf) has its folders
 * in place of the titles, each a link straight to that folder; a phone keeps
 * the titles line (Browse.scss), as its rows have no icon and no menu there.
 * The sources with nothing to show (they answered with nothing, or did not
 * answer) are not rows: they end the page as one line of names, each still a
 * link to its page (on a phone, a heading over a short paragraph of them).
 */
export function SourceGroups({ groups, empty = [], renderRow, firstRowsOf: wholeOf, titleOf, onOpen, onOpenFirst }) {
  const idOf = (row) => row.id ?? row.itemId;
  return (
    <div className="browse-groups browse-groups--sources" data-testid="browse-source-groups">
      {groups.map((group) => (
        <section key={group.key} className="browse-group" aria-label={group.label} data-testid={`browse-source-group-${group.key}`}>
          <Text component="h2" className="browse-group-title">{group.label}</Text>
          <ul className="browse-list browse-list--sources">
            {group.items.map((row) => {
              const first = wholeOf(row);
              return (
                <li key={idOf(row)} className={`browse-source${first.length > 0 ? ' browse-source--whole' : ''}`}>
                  {renderRow(row, { tag: 'div' })}
                  {first.length > 0 && (
                    <ul className="browse-source-first" aria-label={`In ${titleOf(row)}`}>
                      {first.map(({ item, name }) => {
                        const id = idOf(item);
                        return (
                          <li key={id}>
                            <PlainButton className="browse-source-first__link" data-testid={`browse-first-${id}`} data-browse-focus-id={id}
                              onClick={() => onOpenFirst(row, item)}>
                              {name}
                            </PlainButton>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {empty.length > 0 && (
        <section className="browse-group browse-group--empty" aria-label="Sources with nothing in them" data-testid="browse-empty-shelves">
          <Text component="h2" className="browse-group-title">Connected, nothing listed</Text>
          <ul className="browse-empty-shelves__list" aria-label="Connected, nothing listed">
            {empty.map((row) => {
              const id = idOf(row);
              return (
                <li key={id} data-testid={`browse-row-${id}`}>
                  <PlainButton className="browse-empty-shelves__link" data-testid={`browse-open-${id}`} data-browse-focus-id={id}
                    onClick={() => onOpen(row)}>
                    {titleOf(row)}
                  </PlainButton>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
