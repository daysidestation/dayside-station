// DateCells.jsx — the Input cells of a row in a table with date columns
// (ListDraftEditor `columns`). Each cell shows a light card with its "on this
// date" checkbox; the full editor (ContentCombobox, app parameter picker,
// auto-resolve) mounts only while that one cell is being edited.
import React, { createContext, forwardRef, memo, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActionIcon, Checkbox, Menu, Text, UnstyledButton } from '@mantine/core';
import { IconDotsVertical } from '@tabler/icons-react';
import { ActionMenu } from '../../../../frontend/src/lib/ui/ActionMenu.jsx';
import ListInputCell, { CellMark } from './ListInputCell.jsx';
import { ContentValueCard } from './ContentDisplays.jsx';
import { useCatalogContentInfo } from './catalogContentInfo.js';
import { columnStateAttributes, markTexts } from './dateColumns.js';

/**
 * What a cell can ask of the table. The table keeps this object stable for
 * its lifetime, so it never re-renders a cell:
 * - update(itemUid, columnKey, changes): emit an `update-cell` edit
 * - neighbor(columnKey, direction): the next editable column, or null
 * - tabOut(itemUid, columnKey, direction): open that neighbour on the same row
 * - opened(nonce): an open request was carried out; forget it
 */
export const DateCellActions = createContext(null);

/** The pending "open this cell" request: {itemUid, column, nonce} or null. */
export const DateCellOpenRequest = createContext(null);

/**
 * The table's picked-content cache (contentInfoMap), on its own so a cell is
 * not re-rendered by every change to the table's other shared state.
 */
export const DateCellContentInfo = createContext(new Map());
/** The host's mark for a value the catalog cannot resolve ({key, text}), or null. */
export const DateCellUnresolvedMark = createContext(null);

/**
 * The cell's marks, plus the host's unresolved mark when its value is known
 * to be gone. A source that could not be reached adds no mark.
 */
function shownMarks(marks, value, contentInfo, unresolvedMark) {
  const own = marks || [];
  if (!unresolvedMark || !value || !contentInfo?.unresolved || contentInfo.unreachable) return own;
  if (own.some((mark) => mark.key === unresolvedMark.key)) return own;
  return [...own, unresolvedMark];
}

/**
 * When the host's own data marks the cell gone (the server's unresolved mark),
 * an unreachable source still reads as gone: the host already knows.
 */
function knownGone(contentInfo, marks, unresolvedMark) {
  if (!contentInfo?.unreachable || !unresolvedMark) return contentInfo;
  if (!(marks || []).some((mark) => mark.key === unresolvedMark.key)) return contentInfo;
  return { ...contentInfo, unreachable: false };
}

/** One Input cell per date column, for one row. */
export function DateColumnCells({ item, columns, cells }) {
  const request = useContext(DateCellOpenRequest);
  const rowLabel = item.label || 'Row';
  return columns.map((column, columnIndex) => {
    const requested = request?.itemUid === item.uid && request.column === column.key;
    return (
      <div key={column.key} className="col-input" data-column={column.key} {...columnStateAttributes(column)}>
        {!column.skipped && !cells?.[columnIndex]?.absent && (
          <DateCell
            itemUid={item.uid}
            rowLabel={rowLabel}
            rowAction={item.action}
            rowIndex={item.index}
            column={column}
            cell={cells?.[columnIndex] || EMPTY_CELL}
            openNonce={requested ? request.nonce : null}
          />
        )}
      </div>
    );
  });
}

const EMPTY_CELL = Object.freeze({});

// Close reasons after which focus returns to the cell. A pick or Enter that
// commits closes the search without a reason (null).
const REFOCUS_REASONS = new Set([null, undefined, 'escape', 'enter', 'select']);

function sameColumn(a, b) {
  return a.key === b.key
    && a.label === b.label
    && !!a.readOnly === !!b.readOnly
    && !!a.current === !!b.current
    && !!a.skipped === !!b.skipped;
}

/** A cell menu by what it shows: the host keeps each entry's onClick stable for its key. */
function menuWords(menu) {
  return (menu || []).map((entry) => `${entry.key}:${entry.label}`).join('\n');
}

function sameCell(a, b) {
  return (a.value || '') === (b.value || '')
    && a.action === b.action
    && a.active === b.active
    && !!a.filledByRow === !!b.filledByRow
    && !!a.locked === !!b.locked
    && (a.note || '') === (b.note || '')
    && a.noteIcon === b.noteIcon
    && menuWords(a.menu) === menuWords(b.menu)
    && markTexts(a.marks).join('\n') === markTexts(b.marks).join('\n');
}

// A cell re-renders only when what it shows changes: host data is rebuilt on
// every edit, so compare by content, not identity.
function sameCellProps(previous, next) {
  return previous.itemUid === next.itemUid
    && previous.rowLabel === next.rowLabel
    && previous.rowAction === next.rowAction
    && previous.rowIndex === next.rowIndex
    && previous.openNonce === next.openNonce
    && sameColumn(previous.column, next.column)
    && sameCell(previous.cell, next.cell);
}

const DateCell = memo(function DateCell({ itemUid, rowLabel, rowAction, rowIndex, column, cell, openNonce }) {
  const actions = useContext(DateCellActions);
  const contentInfoMap = useContext(DateCellContentInfo);
  const [editing, setEditing] = useState(false);
  const value = cell.value || '';
  // A locked cell (the host's: e.g. what one date alone has) shows, but is not edited here.
  const locked = !!cell.locked;
  const readOnly = !!column.readOnly || locked;
  const rawContentInfo = useCatalogContentInfo(value, contentInfoMap.get(value));
  const unresolvedMark = useContext(DateCellUnresolvedMark);
  const contentInfo = knownGone(rawContentInfo, cell.marks, unresolvedMark);
  const marks = shownMarks(cell.marks, value, contentInfo, unresolvedMark);
  const cellName = `${rowLabel} on ${column.label}`;

  const update = useCallback(
    (changes) => actions.update(itemUid, column.key, changes),
    [actions, itemUid, column.key],
  );

  // The table asked this cell to open (Tab from a neighbour): open once, then
  // tell the table so the request cannot open the cell again later.
  useEffect(() => {
    if (openNonce == null) return;
    if (!readOnly) setEditing(true);
    actions.opened(openNonce);
  }, [openNonce, readOnly, actions]);

  useEffect(() => {
    if (readOnly) setEditing(false);
  }, [readOnly]);

  // When the editor goes idle after a keyboard close (Escape, Enter, a pick),
  // focus comes back to this cell's card, but only if it has not gone
  // anywhere else meanwhile: Tab, a click outside, or the person moving on
  // during a slow resolve all leave focus where it is.
  const cellRef = useRef(null);
  const cardRef = useRef(null);
  const refocusCard = useRef(false);
  const handleIdle = (reason) => {
    refocusCard.current = REFOCUS_REASONS.has(reason);
    setEditing(false);
  };
  useEffect(() => {
    if (editing || !refocusCard.current) return;
    refocusCard.current = false;
    const focused = document.activeElement;
    const focusIsFree = !focused || focused === document.body || cellRef.current?.contains(focused);
    if (focusIsFree) cardRef.current?.focus();
  }, [editing]);

  const note = cell.note ? <CellNote text={cell.note} icon={cell.noteIcon} /> : null;
  const body = note || (editing && !readOnly ? (
    <ListInputCell
      value={value}
      action={cell.action || rowAction}
      contentInfo={contentInfo}
      onCommit={(input) => update({ input })}
      onUpdate={update}
      logIndex={rowIndex}
      logColumn={column.key}
      filledByRow={!!cell.filledByRow}
      marks={marks}
      emptyLabel="Choose…"
      autoOpen
      onIdle={handleIdle}
      canTabOut={(direction) => !!actions.neighbor(column.key, direction)}
      onTabOut={(direction) => actions.tabOut(itemUid, column.key, direction)}
    />
  ) : (
    <CellCard
      ref={cardRef}
      name={cellName}
      value={value}
      contentInfo={contentInfo}
      filledByRow={!!cell.filledByRow}
      marks={marks}
      onOpen={readOnly ? null : () => setEditing(true)}
    />
  ));

  return (
    <div
      ref={cellRef}
      className="input-cell"
      data-off={cell.active === false && !note ? '' : undefined}
      data-noted={note ? '' : undefined}
    >
      {!locked && !note && (
        <Checkbox
          size="xs"
          checked={cell.active !== false}
          onChange={() => update({ active: cell.active === false })}
          aria-label={cellName}
          disabled={readOnly}
        />
      )}
      <div className="input-cell-body">{body}</div>
      {cell.menu?.length > 0 && <CellMenu name={cellName} menu={cell.menu} />}
    </div>
  );
}, sameCellProps);

/** What the cell is instead of a value (the host's words, e.g. "Hidden on this date"). */
function CellNote({ text, icon: Icon }) {
  return (
    <div className="input-cell-note" role="note">
      {Icon && <Icon size={14} aria-hidden="true" />}
      <Text size="xs" span>{text}</Text>
    </div>
  );
}

/** The host's actions for this one cell ([{key, label, icon, onClick}]), behind a ⋮. */
function CellMenu({ name, menu }) {
  return (
    <ActionMenu position="bottom-end" trigger={(
      <ActionIcon variant="subtle" color="gray" size="sm" className="input-cell-menu" aria-label={`More for ${name}`}>
        <IconDotsVertical size={14} />
      </ActionIcon>
    )}>
      {menu.map(({ key, label, icon: Icon, onClick }) => (
        <Menu.Item key={key} leftSection={Icon ? <Icon size={14} /> : null} onClick={onClick}>
          {label}
        </Menu.Item>
      ))}
    </ActionMenu>
  );
}

/** "Title · Source" on hover: a date cell shows no source badge of its own. */
function sourceTooltip(contentInfo) {
  // Content that cannot be found carries its own tooltip; its title is only an id.
  if (!contentInfo?.title || contentInfo.unresolved) return undefined;
  const source = contentInfo.source;
  if (!source) return contentInfo.title;
  return `${contentInfo.title} · ${source.charAt(0).toUpperCase()}${source.slice(1)}`;
}

/** The cell at rest: its value as a card, a button that opens the editor. */
const CellCard = forwardRef(function CellCard({ name, value, contentInfo, filledByRow, marks, onOpen }, ref) {
  // A date that has passed with nothing in it stays blank: nothing can be chosen there.
  if (!onOpen && !value) return null;
  const card = (
    <ContentValueCard
      value={value}
      contentInfo={contentInfo}
      muted={filledByRow}
      mark={<CellMark marks={marks} />}
      emptyLabel="Choose…"
    />
  );
  if (!onOpen) return <div title={sourceTooltip(contentInfo)}>{card}</div>;
  return (
    <UnstyledButton
      ref={ref}
      className="cell-card"
      aria-label={`Change ${name}`}
      title={sourceTooltip(contentInfo)}
      onClick={onOpen}
    >
      {card}
    </UnstyledButton>
  );
});
