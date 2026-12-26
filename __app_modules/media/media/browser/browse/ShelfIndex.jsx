// The pieces of a Browse index page (shelfModel.js): libraries laid out by
// kind, and the sources with nothing to show, folded into one line.
import React, { useState } from 'react';
import { Text } from '@mantine/core';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";

/**
 * Libraries under a heading per kind ("Films", "Series", "Audio"). One group
 * has no heading. Each kind's lead library is its first row, shown larger with
 * pictures of its first titles (`renderRow(row, { lead, square })`).
 */
export function LibraryGroups({ groups, renderRow }) {
  return (
    <div className="browse-groups" data-testid="browse-groups">
      {groups.map((group) => (
        <section key={group.key} className="browse-group" aria-label={group.label ?? undefined} data-testid={`browse-group-${group.key}`}>
          {group.label && <Text component="h3" className="browse-group-title">{group.label}</Text>}
          <ul className="browse-list browse-group-list">
            {group.items.map((row) => renderRow(row, { lead: row === group.lead, square: !!group.square }))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * The sources with nothing to show (they answered with nothing, or did not
 * answer), folded into one line: "11 sources with nothing to show". Opened,
 * each is still a link to its page. `openFor`: the row Back returns focus to;
 * when it is one of these the line starts open.
 */
export function EmptyShelves({ rows, titleOf, onOpen, openFor = null, onToggle = null }) {
  const idOf = (row) => row.id ?? row.itemId;
  const [open, setOpen] = useState(() => rows.some((row) => String(idOf(row)) === String(openFor)));
  const wanted = openFor != null && rows.some((row) => String(idOf(row)) === String(openFor));
  if (!rows.length) return null;
  const shown = open || wanted;
  return (
    <section className="browse-empty-shelves" aria-label="Sources with nothing to show" data-testid="browse-empty-shelves">
      <PlainButton className="browse-empty-shelves__toggle" data-testid="browse-empty-shelves-toggle" aria-expanded={shown}
        onClick={() => { const next = !shown; setOpen(next); onToggle?.(next, rows.length); }}>
        {rows.length === 1 ? '1 source with nothing to show' : `${rows.length} sources with nothing to show`}
        {shown ? <IconChevronUp size={16} aria-hidden /> : <IconChevronDown size={16} aria-hidden />}
      </PlainButton>
      {shown && (
        <ul className="browse-empty-shelves__list">
          {rows.map((row) => {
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
      )}
    </section>
  );
}
