import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Collapse, Group, Select, Stack, Text, TextInput, VisuallyHidden } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import SectionHeader from './SectionHeader.jsx';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import ListsItemRow from './ListsItemRow.jsx';
import ListsItemEditor from './ListsItemEditor.jsx';
import { EmptyItemRow } from './EmptyItemRow.jsx';
import { ListsContext } from './ListsContext.js';
import { columnStateAttributes } from './dateColumns.js';
import { fittingCount, visibleWindow } from './dateWindow.js';
import { DateCellActions, DateCellContentInfo, DateCellOpenRequest, DateCellUnresolvedMark } from './DateCells.jsx';
import { useDateCellActions } from './dateCellActions.js';
import './ContentLists.scss';

const actions = ['play','queue','list','display','launch','open'];
function presentation(item, index) {
  const action = actions.find(key => item[key]);
  const payload = item[action];
  const legacy = typeof item.action === 'string' && item.action ? item.action.toLowerCase() : null;
  const shown = action || legacy || 'play';
  return {...item, index, label:item.label || item.title || '', action:shown[0].toUpperCase()+shown.slice(1), input:action === 'open' ? `app:${payload}` : (typeof payload === 'string' ? payload : payload?.contentId) || item.input || ''};
}
function changesFor(item, changes) {
  const result = {...changes};
  delete result.uid; delete result.index;
  if ('label' in result && item.label == null) { result.title = result.label; delete result.label; }
  if ('action' in result || 'input' in result) {
    const original = presentation(item, 0);
    const view = {...original, ...changes};
    if (view.action !== original.action || view.input !== original.input) {
      // update-item merges, so the legacy input/action encoding must be cleared
      // explicitly or the item carries two targets and the server rejects it.
      for (const action of actions) result[action] = undefined;
      result.input = undefined;
      result.action = undefined;
      const selected = view.action.toLowerCase();
      const action = actions.includes(selected) ? selected : 'play';
      const prior = item[action];
      const input = action === 'open' ? view.input.replace(/^app:\s*/, '') : view.input;
      result[action] = action === 'open' ? input : (prior && typeof prior === 'object' ? {...prior, contentId:input} : {contentId:input});
    } else {
      delete result.action;
      delete result.input;
    }
  }
  return result;
}
const NARROW_QUERY = '(max-width: 700px)';

/** The room the date columns have: the table's width less its row columns'. */
function measureAvailable(view) {
  const header = view.querySelector(':scope > .table-header');
  const fixed = header
    ? [...header.children]
      .filter((cell) => !cell.classList.contains('col-input'))
      .reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0)
    : 0;
  return view.getBoundingClientRect().width - fixed;
}

/** The view's room for dates, measured before paint and again on resize. */
function useAvailableWidth(viewRef, enabled) {
  const [available, setAvailable] = useState(0);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!enabled || !view) return undefined;
    const measure = () => setAvailable(measureAvailable(view));
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, [viewRef, enabled]);
  return available;
}

/**
 * The date columns shown and how to step them: as many whole dates as fit
 * (one at narrow width), opening one date before the focused or current one.
 * step = {previous, next} (functions, or null at an end), or null when every date shows.
 */
function useDateWindow(columns, focusColumn, viewRef) {
  // Read on the first render, so a phone never flashes every column first.
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const available = useAvailableWidth(viewRef, Boolean(columns));
  const [start, setStart] = useState(null);
  useEffect(() => setStart(null), [focusColumn]);
  const count = narrow ? 1 : fittingCount({ available });
  return useMemo(() => {
    if (!columns) return { visibleColumns: null, step: null };
    const shown = visibleWindow({ columns, count, focusKey: focusColumn, start });
    if (!shown.canPrevious && !shown.canNext) return { visibleColumns: shown.columns, step: null };
    const step = {
      previous: shown.canPrevious ? () => setStart(shown.start - 1) : null,
      next: shown.canNext ? () => setStart(shown.start + 1) : null,
    };
    return { visibleColumns: shown.columns, step };
  }, [columns, count, focusColumn, start]);
}

/** The stepping a heading carries: ‹ on the first date shown, › on the last. */
function headingStep(step, index, count) {
  if (!step) return null;
  const own = {};
  if (index === 0) own.previous = step.previous;
  if (index === count - 1) own.next = step.next;
  return Object.keys(own).length ? own : null;
}

/** The Input heading: one plain heading, or one per date column. */
function InputHeadings({ columns, renderColumnHeader, step }) {
  if (!columns) {
    return <div className="col-input"><Text size="xs" fw={600} c="dimmed">Input</Text></div>;
  }
  // While the dates step, a heading keeps its place (keyed by position), so
  // the ‹ or › someone is pressing stays the same control and keeps focus.
  return columns.map((column, index) => (
    <div
      key={step ? `slot-${index}` : column.key}
      className="col-input"
      data-testid="column-heading"
      data-column-heading={column.key}
      {...columnStateAttributes(column)}
    >
      {renderColumnHeader
        ? renderColumnHeader(column, headingStep(step, index, columns.length))
        : <Text size="xs" fw={600} c="dimmed">{column.label}</Text>}
    </div>
  ));
}

/** "Showing Dec 20 to Jan 3", for screen readers, while the dates step. */
function ShownDates({ columns, step }) {
  if (!step || !columns?.length) {
    return null;
  }
  const first = columns[0].label;
  const last = columns[columns.length - 1].label;
  const text = columns.length === 1 ? `Showing ${first}` : `Showing ${first} to ${last}`;
  return <VisuallyHidden role="status" aria-live="polite">{text}</VisuallyHidden>;
}

/**
 * Emits UID-addressed list commands; the parent owns all mutations and IDs.
 *
 * Optional date columns: `columns` ([{key, label, current, readOnly, skipped, noAdd}]); with only `noAdd`
 * columns shown, there is no empty row to add from
 * repeats the Input column once per column, `cellFor(item, column)` gives each
 * cell's `{value, action, active, filledByRow, marks}` (marks: [{key, text}], the host's
 * wording), and optionally `absent` (nothing on that date: the cell is empty),
 * `locked` (shown, not edited: no checkbox), `note` (+ `noteIcon`: what the cell
 * reads as instead of a value) and `menu` ([{key, label, icon, onClick}]: the
 * cell's own ⋮; keep each onClick stable for its key, cells re-render by
 * content). A list item with `locked: true` is shown but not edited as a row
 * (host `rowActionsFor` actions stay). A cell edit is
 * emitted as `{type:'update-cell', itemUid, column, changes}`. Without
 * `columns` the table renders and behaves exactly as an ordinary list.
 * Only whole date columns show, as many as fit (one below 700 px), opening on
 * `focusColumn` (else the current date) with at most one date before it.
 * `renderColumnHeader(column, step)` gets ‹ (`step.previous`) on the first
 * date shown and › (`step.next`) on the last; `onShownDates(keys)` hears the dates shown.
 *
 * Host additions per row, with or without columns: `indicatorsFor(item)`
 * gives Config-column indicators ([{key, icon, label}]) and
 * `paramSectionsFor(item)` gives parameters-modal sections ([{key, title, render}]),
 * and `rowActionsFor(item)` adds items to the row's ⋮ ([{key, label, icon, onClick}]).
 * `unresolvedMark` ({key, text}) marks a date cell whose value the catalog
 * cannot resolve, from the moment it is committed.
 * `sectionEdits={false}` hides adding and keyboard-editing sections, for a
 * host whose sections are fixed.
 * `inlineAdd` ends each section with the Lists table's empty row instead of
 * the "Add item" form: a pick there adds the row (on the current date, with
 * columns: `add-item` then carries `column`).
 */
export default function ListDraftEditor({
  list, onEdit, renderItemSettings, readOnly = false, allowParams = false,
  columns = null, cellFor, renderColumnHeader, focusColumn, indicatorsFor, paramSectionsFor,
  sectionEdits = true, inlineAdd = false, onShownDates, rowActionsFor, unresolvedMark = null,
}) {
  const viewRef = useRef(null);
  const { visibleColumns, step } = useDateWindow(columns, focusColumn, viewRef);
  const shownKeys = visibleColumns ? visibleColumns.map((column) => column.key).join('\n') : '';
  useEffect(() => {
    if (shownKeys) onShownDates?.(shownKeys.split('\n'));
  }, [shownKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(null);
  const [cache, setCache] = useState(new Map());
  const [collapsed, setCollapsed] = useState(() => new Set());
  const toggle = uid => setCollapsed(old => { const next = new Set(old); next.has(uid) ? next.delete(uid) : next.add(uid); return next; });
  const editingView = useMemo(() => editing?.item ? presentation(editing.item, 0) : null, [editing]);
  const sections = list.sections || [];
  const flatItems = useMemo(() => sections.flatMap((section, sectionIndex) =>
    section.items.map((item, itemIndex) => ({ ...presentation(item, itemIndex), sectionIndex, itemIndex }))
  ), [sections]);
  const setContentInfo = useCallback((id, info) => setCache(old => new Map(old).set(id,info)), []);
  const context = useMemo(() => ({sections,flatItems,contentInfoMap:cache,setContentInfo,inUseImages:new Set()}),[sections,flatItems,cache,setContentInfo]);
  const sensors = useSensors(useSensor(PointerSensor),useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}));
  const emit = edit => { if (!readOnly) onEdit(edit); };
  const emitInlineAdd = (section, added) => {
    const { column, ...item } = added;
    const edit = { type: 'add-item', sectionUid: section.uid, item: changesFor({}, item) };
    if (column) {
      edit.column = column;
    }
    emit(edit);
  };
  const { actions: dateCellActions, request: openRequest } = useDateCellActions(visibleColumns, emit);
  const columnProps = (item) => {
    const host = {
      extraIndicators: indicatorsFor?.(item),
      paramSections: paramSectionsFor?.(item),
      extraActions: rowActionsFor?.(item),
    };
    if (!visibleColumns) return host;
    return {
      ...host,
      columns: visibleColumns,
      cells: visibleColumns.map((column) => cellFor?.(item, column) || {}),
    };
  };
  const move = (section,index,direction) => {
    const item=section.items[index];
    if (direction === 'up' && index > 0) emit({type:'move-item',itemUid:item.uid,beforeUid:section.items[index-1].uid});
    if (direction === 'down' && index < section.items.length-1) emit({type:'move-item',itemUid:item.uid,beforeUid:section.items[index+2]?.uid ?? null});
  };
  // The row menu's Reorder actions: to the top, to the bottom, or into another section.
  const moveItemTo = (section, index, item, action, target) => {
    if (action === 'top' && index) {
      emit({type:'move-item',itemUid:item.uid,beforeUid:section.items[0].uid});
    }
    if (action === 'bottom' && index < section.items.length - 1) {
      emit({type:'move-item',itemUid:item.uid,beforeUid:null});
    }
    if (action === 'section') {
      emit({type:'move-item',itemUid:item.uid,toSectionUid:sections[target].uid,beforeUid:null});
    }
  };
  const collisionDetection = args => {
    const kind = String(args.active.id).split(':')[0];
    return closestCenter({...args, droppableContainers:args.droppableContainers.filter(container => String(container.id).startsWith(`${kind}:`) && container.id !== args.active.id)});
  };
  const dragEnd = ({active,over}) => {
    if (readOnly || !over || active.id === over.id) return;
    const parse = id => { const match = String(id).match(/^(row|content):(.*)$/); if (!match) return null; for (let section=0;section<sections.length;section++) { const index=sections[section].items.findIndex(item=>item.uid===match[2]); if (index>=0) return {type:match[1],section,index}; } return null; };
    const a=parse(active.id), b=parse(over.id);
    if (!a || !b || a.type !== b.type) return;
    const first=sections[a.section]?.items[a.index], second=sections[b.section]?.items[b.index];
    if (!first || !second || first.uid === second.uid) return;
    if (a.type === 'content') emit({type:'swap-items',firstUid:first.uid,secondUid:second.uid});
    else emit({type:'move-item',itemUid:first.uid,...(a.section !== b.section ? {toSectionUid:sections[b.section].uid}:{}),beforeUid:a.section === b.section && a.index < b.index ? sections[b.section].items[b.index+1]?.uid ?? null : second.uid});
  };
  const viewClass = columns ? 'lists-view has-columns' : 'lists-view';
  return <ListsContext.Provider value={context}>
    <DateCellActions.Provider value={dateCellActions}>
    <DateCellOpenRequest.Provider value={openRequest}>
    <DateCellContentInfo.Provider value={cache}>
    <DateCellUnresolvedMark.Provider value={unresolvedMark}>
    <Stack ref={viewRef} className={viewClass} gap="xs">
    {flatItems.length > 0 && <div className="table-header">
      <div className="col-active"></div><div className="col-drag"></div>
      <div className="col-index"><Text size="xs" fw={600} c="dimmed">#</Text></div><div className="col-icon"></div>
      <div className="col-label"><Text size="xs" fw={600} c="dimmed">Label</Text></div><div className="col-divider"></div><div className="col-content-drag"></div>
      <div className="col-action"><Text size="xs" fw={600} c="dimmed">Action</Text></div><div className="col-preview"></div>
      <InputHeadings columns={visibleColumns} renderColumnHeader={renderColumnHeader} step={step}/>
      <ShownDates columns={visibleColumns} step={step}/>
      <div className="col-config"><Text size="xs" fw={600} c="dimmed">Config</Text></div><div className="col-menu"></div>
    </div>}<DndContext sensors={sensors} collisionDetection={collisionDetection} onDragEnd={dragEnd}><Stack gap="md">{sections.map((section, si) => <section key={section.uid} className="section-container">
    <div inert={readOnly ? '' : undefined}><SectionHeader showSettings={false} section={section} sectionIndex={si} collapsed={collapsed.has(section.uid)} onToggleCollapse={()=>toggle(section.uid)} onUpdate={(_,updates)=>updates && emit({type:'update-section',sectionUid:section.uid,changes:{title:updates.title || ''}})} onDelete={()=>emit({type:'delete-section',sectionUid:section.uid})} onDuplicate={()=>emit({type:'duplicate-section',sectionUid:section.uid})} onMoveUp={()=>emit({type:'move-section',sectionUid:section.uid,beforeUid:sections[si-1].uid})} onMoveDown={()=>emit({type:'move-section',sectionUid:section.uid,beforeUid:sections[si+2]?.uid ?? null})} isFirst={si===0} isLast={si===sections.length-1} itemCount={section.items.length}/></div>
    {!readOnly && sectionEdits && <div className="draft-kbd-actions" aria-label={`Keyboard actions for section ${si+1}`} role="group"><TextInput size="xs" aria-label={`Section ${si+1} title`} value={section.title || ''} onChange={e=>emit({type:'update-section',sectionUid:section.uid,changes:{title:e.currentTarget.value}})}/><Button size="compact-xs" variant="subtle" onClick={()=>emit({type:'delete-section',sectionUid:section.uid})}>Delete section</Button><Button size="compact-xs" variant="subtle" onClick={()=>emit({type:'duplicate-section',sectionUid:section.uid})}>Duplicate section</Button><Button size="compact-xs" variant="subtle" disabled={si===0} onClick={()=>emit({type:'move-section',sectionUid:section.uid,beforeUid:sections[si-1].uid})}>Move section up</Button><Button size="compact-xs" variant="subtle" disabled={si===sections.length-1} onClick={()=>emit({type:'move-section',sectionUid:section.uid,beforeUid:sections[si+2]?.uid ?? null})}>Move section down</Button></div>}
    <Collapse in={!collapsed.has(section.uid)}>
    <SortableContext items={section.items.map(item=>`row:${item.uid}`)} strategy={verticalListSortingStrategy}><div className="items-container">{section.items.map((item,index) => {const view=presentation(item,index), label=view.label || `item ${index+1}`; return <div key={item.uid}>
      <div inert={readOnly ? '' : undefined}><ListsItemRow
        dragId={item.uid}
        allowParams={allowParams}
        {...columnProps(item)}
        allowSublistNavigation={false}
        allowNewSection={false}
        item={view}
        sectionIndex={si}
        sectionCount={sections.length}
        sections={sections}
        itemCount={section.items.length}
        onUpdate={changes=>emit({type:'update-item',itemUid:item.uid,changes:changesFor(item,changes)})}
        onToggleActive={()=>emit({type:'update-item',itemUid:item.uid,changes:{active:item.active === false}})}
        onDelete={()=>emit({type:'delete-item',itemUid:item.uid})}
        onDuplicate={()=>emit({type:'duplicate-item',itemUid:item.uid})}
        onEdit={()=>!readOnly && setEditing({item,sectionUid:section.uid})}
        onMoveItem={(action,target)=>moveItemTo(section,index,item,action,target)}
      /></div>
      {!readOnly && !item.locked && <div className="draft-kbd-actions" role="group" aria-label={`Keyboard actions for ${label}`}><Group gap="xs"><Button size="xs" variant="subtle" disabled={index===0} onClick={()=>move(section,index,'up')}>Move {label} up</Button><Button size="xs" variant="subtle" disabled={index===section.items.length-1} onClick={()=>move(section,index,'down')}>Move {label} down</Button><Button size="xs" variant="subtle" onClick={()=>setEditing({item,sectionUid:section.uid})}>Edit {label}</Button><Button size="xs" variant="subtle" onClick={()=>emit({type:'delete-item',itemUid:item.uid})}>Delete {label}</Button><Select size="xs" w={180} comboboxProps={{withinPortal:false}} aria-label={`Swap ${label} with`} placeholder="Swap with" value={null} data={sections.flatMap(s=>s.items.filter(other=>other.uid!==item.uid).map(other=>({value:other.uid,label:other.label || other.title || other.uid})))} onChange={uid=>uid && emit({type:'swap-items',firstUid:item.uid,secondUid:uid})}/></Group></div>}
      {renderItemSettings?.({item,readOnly})}</div>; })}</div></SortableContext>
    {!readOnly && inlineAdd && !(visibleColumns?.length && visibleColumns.every((column) => column.noAdd)) && (
      <EmptyItemRow
        columns={visibleColumns}
        nextIndex={section.items.length}
        onAdd={(added) => emitInlineAdd(section, added)}
      />
    )}
    {!readOnly && !inlineAdd && <Button size="compact-sm" variant="subtle" color="gray" leftSection={<IconPlus size={14}/>} mt={4} onClick={()=>setEditing({item:null,sectionUid:section.uid})}>Add item</Button>}</Collapse></section>)}</Stack></DndContext>
    {!readOnly && sectionEdits && <Group><Button size="xs" variant="light" leftSection={<IconPlus size={14}/>} onClick={()=>emit({type:'add-section',section:{title:`Section ${sections.length+1}`,items:[]}})}>Add section</Button></Group>}
    <ListsItemEditor hideSection opened={!!editing && !readOnly} item={editingView} sections={sections} onClose={()=>setEditing(null)} onSave={payload=>{if(editing.item) { emit({type:'update-item',itemUid:editing.item.uid,changes:changesFor(editing.item,payload)}); } else emit({type:'add-item',sectionUid:editing.sectionUid,item:changesFor({},payload)}); setEditing(null);}}/>
    </Stack>
    </DateCellUnresolvedMark.Provider>
    </DateCellContentInfo.Provider>
    </DateCellOpenRequest.Provider>
    </DateCellActions.Provider>
  </ListsContext.Provider>;
}
