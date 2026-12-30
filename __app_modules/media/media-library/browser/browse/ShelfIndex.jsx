// The pieces of a Browse index page (shelfModel.js): libraries laid out by
// kind, the line on the root that leads to the other sources, and those
// sources' own page: a table by what they are for, ending with the names of
// the ones that have nothing to show.
import React from 'react';
import { Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { sourceRootPresentation } from "../search/resultPresentation.js";
import { sourceIconFor } from "./sourceIcons.jsx";
import { FEATURED_SOURCE, groupColumns } from "./shelfModel.js";

/**
 * Libraries under a heading per kind ("Films", "Series", "Audio"). One group
 * has no heading. Each kind's lead library is its first row, shown larger
 * (`renderRow(row, { lead })`). The kinds are dealt into two columns
 * (shelfModel.groupColumns), side by side on a wide screen and one after the
 * other below that. `shape`: these are the groups of a loading shape.
 */
export function LibraryGroups({ groups, renderRow, shape = false }) {
  const named = (id) => (shape ? undefined : id);
  return (
    <div className="browse-groups browse-groups--libraries" data-testid={named('browse-groups')}>
      {groupColumns(groups).map((column) => (
        <div key={column[0].key} className="browse-column">
          {column.map((group) => (
            <section key={group.key} className="browse-group" aria-label={group.label ?? undefined} data-testid={named(`browse-group-${group.key}`)}>
              {group.label && <Text component="h3" className="browse-group-title">{group.label}</Text>}
              <ul className="browse-list browse-group-list">
                {group.items.map((row, at) => renderRow(row, { lead: row === group.lead, at }))}
              </ul>
            </section>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---- The shape of the Catalog's first page ----

/**
 * What a shelf's count and first titles hold open until its own read answers.
 * `at` chooses the width, which is the same every time. `titles`: the row names its first titles.
 */
export function ShelfCountShape({ at = 0, titles = true }) {
  return (
    <>
      <span className="browse-row-count"><SkeletonText width="3.5ch" /></span>
      {titles && <span className="browse-row-samples"><SkeletonText width={SAMPLE_WIDTHS[at % SAMPLE_WIDTHS.length]} /></span>}
    </>
  );
}
const SAMPLE_WIDTHS = ['54%', '64%', '44%', '60%', '50%'];
const NAME_WIDTHS = ['6em', '7em', '4em', '6.5em', '8em', '5em'];

/** One shelf's row, by the classes of the real one (BrowseView's row, ResultRow). `name`, `icon`: what is fixed. */
function ShelfRowShape({ kind, lead = false, at = 0, name = null, icon = <Skeleton height="1.25rem" width="1.25rem" radius="sm" />, titles = true }) {
  return (
    <div className={`browse-row result-row browse-row--shelf browse-row--${kind}${lead ? ' browse-row--lead' : ''}`}>
      <span className="result-row-main">
        {kind === 'source' && <span className="media-result-thumb media-result-thumb--icon">{icon}</span>}
        <span className="media-result-text">
          <span className="media-result-title">{name ?? <SkeletonText width={lead ? '3.5em' : NAME_WIDTHS[at % NAME_WIDTHS.length]} />}</span>
          <span className="media-result-subtitle"><ShelfCountShape at={at} titles={titles} /></span>
        </span>
      </span>
    </div>
  );
}

// The kinds a household's libraries usually fall into, with the usual number of each.
const rowsOf = (count, key) => Array.from({ length: count }, (_, at) => ({ key: `${key}-${at}`, at, lead: at === 0 }));
const shapeGroup = (key, label, count) => { const items = rowsOf(count, key); return { key, label, items, lead: items[0] }; };
const LIBRARY_SHAPE = [shapeGroup('films', 'Films', 5), shapeGroup('series', 'Series', 7), shapeGroup('audio', 'Audio', 10)];
const READING_SHAPE = { ...shapeGroup('reading', 'Books and magazines', 2), lead: null };

/** The libraries by kind. `reading`: with the books and magazines after them, as the Catalog lists them. */
export function LibraryGroupsShape({ reading = false }) {
  return (
    <div aria-hidden="true">
      <LibraryGroups shape groups={reading ? [...LIBRARY_SHAPE, READING_SHAPE] : LIBRARY_SHAPE}
        renderRow={(row, { lead }) => (
          <li key={row.key} className="browse-shape-row">
            <ShelfRowShape kind={row.key.startsWith('reading') ? 'source' : 'library'} lead={lead} at={row.at} />
          </li>
        )} />
    </div>
  );
}
export const CatalogLibrariesShape = () => <LibraryGroupsShape reading />;

/** The Catalog's first page before anything of it is known: every part where it ends up. */
export function CatalogShape() {
  const featured = { id: `${FEATURED_SOURCE}:`, title: FEATURED_SOURCE, itemType: 'container' };
  return (
    <div className="browse-index browse-index--featured" aria-hidden="true">
      <div className="browse-featured">
        <ShelfRowShape kind="source" name={sourceRootPresentation(featured).title} icon={sourceIconFor(featured)} titles={false} />
        <CatalogLibrariesShape />
      </div>
      <div className="browse-sources-link">
        <div className="browse-sources__toggle">
          <span className="browse-sources-title">Other sources</span>
          <SourceNamesShape />
        </div>
      </div>
    </div>
  );
}

function SourceNamesShape() {
  return <span className="browse-sources__names"><SkeletonText width="24em" /></span>;
}

/** What Back returns focus to after the other sources' page. */
export const OTHER_SOURCES_FOCUS_ID = 'other-sources';

/**
 * The root's last line: "Other sources", then the names of those known to
 * hold something. It is a link to their page. `settled`: every source has
 * answered, so the line of names is whole; until then its room is held.
 */
export function OtherSourcesLink({ names, settled = true, onOpen }) {
  return (
    <section className="browse-sources-link" aria-label="Other sources" data-testid="browse-sources">
      <Text component="h2" className="browse-sources-heading">
        <PlainButton className="browse-sources__toggle" data-testid="browse-sources-open" data-browse-focus-id={OTHER_SOURCES_FOCUS_ID} onClick={onOpen}>
          <span className="browse-sources-title">Other sources</span>
          {!settled ? <SourceNamesShape /> : names.length > 0 && <span className="browse-sources__names">{names.join(', ')}</span>}
          {settled && <IconChevronRight size={16} aria-hidden />}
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
