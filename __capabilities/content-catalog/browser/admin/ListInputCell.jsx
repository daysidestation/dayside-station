// ListInputCell.jsx — the Input cell of a list row: the content card when
// showing, the unified ContentCombobox when editing, the app parameter picker
// when the picked app needs a parameter, and the capability warning under it.
// Moved unchanged out of ListsItemRow so a row renders it once (an ordinary
// list), and a date cell mounts it while that cell is being edited.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from '@mantine/core';
import ContentCombobox from '../combobox/ContentCombobox.jsx';
import { useAutoResolve } from '../combobox/useAutoResolve.js';
import { isContentIdLike } from '../lib/contentSearchLogic.js';
import { ContentValueCard, contentInfoFromPick } from './ContentDisplays.jsx';
import { AppParamPicker, AppParamResolutionNotice } from './AppParamPicker.jsx';
import { useAppParamOptions } from './useAppParamOptions.js';
import { CapabilityWarning } from './CapabilityWarning.jsx';
import { useListsContext } from './ListsContext.js';
import { markTexts } from './dateColumns.js';
import { getChildLogger } from '../../../../frontend/src/lib/logging/singleton.js';

let _adminLog;
function adminLog(component) {
  if (!_adminLog) _adminLog = getChildLogger({ app: 'admin', sessionLog: true });
  return component ? _adminLog.child({ component }) : _adminLog;
}

/**
 * @param {object} props
 * @param {string} props.value - the committed content id ('' when unset)
 * @param {string} props.action - the row's action label ('Play', 'Open', …)
 * @param {object|null|undefined} props.contentInfo - resolved display info (undefined while loading)
 * @param {(value: string) => void} props.onCommit - a new content id was chosen
 * @param {(patch: object) => void} props.onUpdate - patch from the capability warning's fix
 * @param {boolean} [props.readOnly] - show the card only; clicking does nothing
 * @param {number} [props.logIndex] - the row index, stamped on log events
 *
 * Optional, for date-column cells (DateCells.jsx):
 * @param {string} [props.logColumn] - the date column's key, stamped on log events
 * @param {boolean} [props.filledByRow] - the row filled this value itself: reduced emphasis
 * @param {{key: string, text: string}[]} [props.marks] - the host's marks, one small mark after the title
 * @param {string} [props.emptyLabel] - text of the empty placeholder
 * @param {boolean} [props.autoOpen] - open the search as soon as the cell mounts
 * @param {(reason: string|null) => void} [props.onIdle] - after autoOpen: the search has
 *   closed and nothing is pending (no parameter prompt, no background resolve); reason is
 *   the combobox's close reason ('tab', 'escape', …) or null
 * @param {(direction: 1|-1) => boolean} [props.canTabOut] - is there a cell to Tab to
 * @param {(direction: 1|-1) => void} [props.onTabOut] - Tab (1) or Shift+Tab (-1) closed the search
 */
export default function ListInputCell({
  value,
  action,
  contentInfo,
  onCommit,
  onUpdate,
  readOnly = false,
  logIndex,
  logColumn,
  filledByRow = false,
  marks,
  emptyLabel,
  autoOpen = false,
  onIdle,
  canTabOut,
  onTabOut,
}) {
  // Logged under the row's component name: these events (input.change,
  // app_param.prompt) were the row's before the cell was extracted, and
  // log-store queries match on it.
  const log = useMemo(() => adminLog('ListsItemRow'), []);
  const logFields = logColumn ? { index: logIndex, column: logColumn } : { index: logIndex };
  const { setContentInfo } = useListsContext();
  const {
    resolution: pendingApp, timing: optionTiming,
    select: selectAppParam,
    retry: retryAppParam,
    clear: clearAppParam,
  } = useAppParamOptions();

  // Autosave the committed content id (twin parity: ignore empty/unchanged).
  const commitInput = (next) => {
    if (next && next !== value) {
      log.info('input.change', { ...logFields, oldInput: value, newInput: next });
      onCommit(next);
    }
  };

  // Phase 0 auto-resolve: freeform commits search in the background and
  // replace the value only if it hasn't changed since.
  const { maybeResolve, cancel: cancelAutoResolve, pending: resolving } = useAutoResolve({
    value,
    onChange: (id, choice) => {
      if (choice?.title) setContentInfo(id, contentInfoFromPick(id, choice));
      commitInput(id);
    },
  });

  // Receives (id, item?) from ContentCombobox.
  const handleChange = (next, selectedItem) => {
    // App that needs a parameter → show the param picker instead of saving.
    if (selectedItem?.isApp && selectedItem.hasParam) {
      log.info('app_param.prompt', { ...logFields, appId: selectedItem.appId, paramName: selectedItem.param?.name });
      selectAppParam({ appId: selectedItem.appId, param: selectedItem.param });
      return;
    }
    clearAppParam();
    // Seed the shared content-info cache from the picked item so the display
    // card renders instantly instead of flashing "Resolving...".
    if (next && selectedItem?.title) {
      setContentInfo(next, contentInfoFromPick(next, selectedItem));
    }
    // Freeform (non id-like) commit — kick off background auto-resolve.
    if (next && !selectedItem && !isContentIdLike(next)) {
      maybeResolve(next, 'row-commit');
    }
    commitInput(next);
  };

  // Tab leaves the open search for the neighbouring cell. Only a Tab typed in
  // the search box counts; it is remembered at keydown (capture), acted on
  // when the combobox closes, and forgotten once the key event is over.
  const tabDirection = useRef(null);
  const closeReason = useRef(null);
  const handleKeyDownCapture = (event) => {
    if (event.key !== 'Tab' || !onTabOut || event.target.tagName !== 'INPUT') return;
    const direction = event.shiftKey ? -1 : 1;
    if (!canTabOut?.(direction)) return;
    event.preventDefault();
    tabDirection.current = direction;
  };
  const forgetTab = () => {
    tabDirection.current = null;
  };
  const handleClose = (reason) => {
    closeReason.current = reason;
    const direction = tabDirection.current;
    tabDirection.current = null;
    if (reason === 'tab' && direction) onTabOut(direction);
  };

  // After autoOpen, the cell is idle once the search shows its card again and
  // no work is pending: a parameter prompt, or a background resolve, keeps
  // the editor (and that work) mounted.
  const wasOpened = useRef(false);
  const [closed, setClosed] = useState(false);
  const busy = !!pendingApp || resolving;
  useEffect(() => {
    if (!autoOpen || !closed || busy) return;
    onIdle?.(closeReason.current);
    // onIdle is the host's; only the cell's own state decides when to call it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, closed, busy]);
  const startEdit = (onStartEdit) => {
    closeReason.current = null;
    setClosed(false);
    cancelAutoResolve();
    onStartEdit();
  };
  const card = (onStartEdit) => (
    <ContentValueCard
      value={value}
      contentInfo={contentInfo}
      onStartEdit={onStartEdit}
      muted={filledByRow}
      mark={<CellMark marks={marks} />}
      emptyLabel={emptyLabel}
    />
  );

  if (readOnly) return card();

  const combobox = (
    <ContentCombobox
      value={value}
      onChange={handleChange}
      onClose={handleClose}
      appResults
      selectContainers
      renderValue={({ onStartEdit }) => (
        <>
          {card(() => startEdit(onStartEdit))}
          {autoOpen && <OpenOnMount opened={wasOpened} open={onStartEdit} onClosed={() => setClosed(true)} />}
        </>
      )}
    />
  );

  return (
    <>
      {pendingApp?.phase === 'ready' ? (
        <AppParamPicker
          appId={pendingApp.appId}
          param={pendingApp.param}
          options={pendingApp.options}
          onCommit={(fullId) => { clearAppParam(); commitInput(fullId); }}
          onCancel={clearAppParam}
        />
      ) : (
        <>
          <AppParamResolutionNotice timing={optionTiming} resolution={pendingApp} onRetry={retryAppParam} onCancel={clearAppParam} />
          {onTabOut
            ? <div onKeyDownCapture={handleKeyDownCapture} onKeyDown={forgetTab}>{combobox}</div>
            : combobox}
        </>
      )}
      {/* Catches an action pointed at a source that can't perform it — the
          failure mode that rendered `action: Display` on a files: image as a
          blank frame with no error on either the screen or this preview. */}
      <CapabilityWarning input={value} action={action} onUpdate={onUpdate} />
    </>
  );
}

/** One small mark after a cell's title; its tooltip is the host's own wording. */
export function CellMark({ marks }) {
  const texts = markTexts(marks);
  if (texts.length === 0) return null;
  const text = texts.join(' · ');
  return (
    <Tooltip label={text} withArrow position="top">
      <span className="cell-flag" role="img" aria-label={text}>●</span>
    </Tooltip>
  );
}

/**
 * For a cell that mounts its editor on demand: the first time the closed
 * combobox shows its card, open the search; any later time, the search has
 * closed again, so report that.
 */
function OpenOnMount({ opened, open, onClosed }) {
  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      open();
      return;
    }
    onClosed();
    // Runs when this card (re)appears, which is when the combobox is closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
