import React, { useMemo, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconDots, IconGripVertical, IconSearch, IconX } from '@tabler/icons-react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { ContextMenu } from '../../../../frontend/src/lib/ui/ContextMenu.jsx';
import { dateRange, editionLabel, groupedWeeks, monthTitle, volumeLabel } from './watchlistSchedule.js';

const labels = {
  held: 'On hold', missed: 'Catch up', current: 'Unread', complete: 'Complete',
  future: 'Scheduled', unavailable: 'Unavailable',
};
function readingStatus(item) {
  if (item.status === 'current' && item.rank === 1) return 'Up next';
  if (item.status === 'current' && item.percent > 0) return Math.round(item.percent) + '%';
  return labels[item.status] || 'Unread';
}

function ReadingRow({ item, disabled, onActions }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: item.uid, disabled });
  return <div className="reading-row" ref={setNodeRef}
    style={{ transform: transform && 'translateY(' + transform.y + 'px)', transition }}
    onContextMenu={event => onActions(event, item)}>
    <span {...attributes} {...listeners} className="reading-grip" aria-hidden="true" tabIndex={-1}>
      <IconGripVertical size={16} />
    </span>
    <strong>{item.title}</strong>
    <small data-state={item.status}>{readingStatus(item)}</small>
    <ActionIcon variant="subtle" color="gray" className="ds-touch-target" aria-label={'Actions for ' + item.title}
      onKeyDown={event => {
        if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') onActions(event, item);
      }}
      onClick={event => onActions(event, item)}>
      <IconDots size={18} />
    </ActionIcon>
  </div>;
}

function canMove(a, b) {
  return b && b.sectionIndex === a.sectionIndex && a.uid !== b.uid;
}

function Week({ week, current, query, onActions, edit, locked, expanded, toggle, rootRef }) {
  const items = week.items;
  const visible = query ? items.filter(item => item.title.toLowerCase().includes(query)) : items;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const open = expanded ?? (current || !!query);
  if (!visible.length) return null;
  return <div className="reading-week" data-current={current} ref={rootRef}>
    <div className="reading-summary">
      <button type="button" className="reading-window" aria-expanded={open} onClick={toggle}>
        <span>{dateRange(week)}</span>
        <strong>{current ? 'Current week' : visible[0].title + (visible.length > 1 ? ' +' + (visible.length - 1) : '')}</strong>
      </button>
      <small>{items.filter(item => item.complete).length} / {items.length} complete</small>
    </div>
    {open && <DndContext sensors={sensors} collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        const from = items.findIndex(item => item.uid === active.id);
        const to = items.findIndex(item => item.uid === over?.id);
        if (from >= 0 && canMove(items[from], items[to])) {
          edit({ uid: active.id, target: over.id, after: to > from });
        }
      }}>
      <SortableContext items={visible.map(item => item.uid)} strategy={verticalListSortingStrategy}>
        {visible.map(item => <ReadingRow key={item.uid} item={item} disabled={locked || !!query}
          onActions={(event, row) => onActions(event, row, week)} />)}
      </SortableContext>
    </DndContext>}
  </div>;
}

function ReadingDialog({ action, item, week, weeks, onEdit, onClose }) {
  const [start, setStart] = useState(week.start);
  const [end, setEnd] = useState(week.end);
  const [destination, setDestination] = useState('');
  const move = action === 'Move to week';
  const options = weeks.filter(w => w.key !== week.key && canMove(item, w.items.at(-1)));
  const selected = move ? options.find(w => w.key === destination) : null;
  return <Modal opened centered title={item.title} onClose={onClose} closeButtonProps={{ 'aria-label': 'Close' }}>
    {action === 'Progress' ? <>
      <p>{dateRange(week)} · {readingStatus(item)}</p>
      {item.inheritedHold && <p>Disabled by list or visibility settings. Open the list editor to change them.</p>}
      {item.status === 'held' && !item.inheritedHold && <p>Resume this reading to return it to the queue.</p>}
      {item.status === 'unavailable' && <p>No eligible recording is available for the next translation.</p>}
      {!!item.rank && <p>Number {item.rank} in playback order · {editionLabel(item.version)}</p>}
      {item.editions.map(edition => <p key={edition.version}>
        <b>{editionLabel(edition.version)}</b> · {edition.complete ? 'Complete' : Math.round(edition.percent || 0) + '%'}
        {!edition.readable && ' · Text unavailable'}{!edition.playable && ' · Audio unavailable'}
      </p>)}
    </> : <form onSubmit={event => {
      event.preventDefault();
      onEdit(move
        ? { uid: item.uid, target: selected.items.at(-1).uid, after: true, start: selected.start, end: selected.end }
        : { uid: item.uid, start, end });
      onClose();
    }}>
      <Stack gap="md">
        {move ? <>
          <label className="watchlist-field">Move from {dateRange(week)} to
            <select value={destination} required onChange={event => setDestination(event.target.value)}>
              <option value="">Choose a week</option>
              {options.map(w => <option key={w.key} value={w.key}>{dateRange(w)} · {w.start.slice(0, 4)}</option>)}
            </select>
          </label>
          {selected && <div role="status">New dates {selected.start} – {selected.end}. Position {selected.items.length + 1}, after {selected.items.at(-1).title}. Saved progress stays with this reading.</div>}
        </> : <Group grow>
          <TextInput type="date" label="Starts" required value={start} onChange={e => setStart(e.target.value)} />
          <TextInput type="date" label="Ends" required min={start} value={end} onChange={e => setEnd(e.target.value)} />
        </Group>}
        <Group justify="flex-end">
          <Button variant="subtle" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={move && !selected}>{move ? 'Move reading' : 'Apply dates'}</Button>
        </Group>
      </Stack>
    </form>}
  </Modal>;
}

function TranslationOrder({ schedule, edit }) {
  const strategy = schedule.translationStrategy || 'rotation';
  return <>
    <label className="watchlist-field">Translations
      <select value={strategy} onChange={event => edit({ metadata: 'translationStrategy', value: event.target.value })}>
        <option value="rotation">Rotation</option>
        <option value="fallback">Fallback</option>
      </select>
    </label>
    <p>{strategy === 'rotation' ? 'Complete each translation in order.' : 'Use the first available translation. Completing one is enough.'}</p>
    {Object.entries(schedule.versions).map(([volume, editions]) => {
      const label = volumeLabel(volume);
      const available = (schedule.availableVersions?.[volume] || []).filter(key => !editions.includes(key));
      const update = next => edit({ volume, editions: next });
      const swap = (i, j) => {
        const next = [...editions];
        [next[i], next[j]] = [next[j], next[i]];
        update(next);
      };
      return <section key={volume}>
        <h3>{label}</h3>
        {editions.map((version, i) => <Group key={version} gap={4} className="edition-row">
          <small>{i + 1}.</small>
          <span>{editionLabel(version)}</span>
          {editions.length > 1 && <>
            <ActionIcon variant="subtle" disabled={!i} aria-label={'Move ' + editionLabel(version) + ' up'}
              onClick={() => swap(i, i - 1)}><IconArrowUp size={16} /></ActionIcon>
            <ActionIcon variant="subtle" disabled={i === editions.length - 1} aria-label={'Move ' + editionLabel(version) + ' down'}
              onClick={() => swap(i, i + 1)}><IconArrowDown size={16} /></ActionIcon>
            <ActionIcon variant="subtle" color="gray" aria-label={'Remove ' + editionLabel(version)}
              onClick={() => update(editions.filter(key => key !== version))}><IconX size={16} /></ActionIcon>
          </>}
        </Group>)}
        {available.length > 0 && <select value="" aria-label={'Add translation for ' + label}
          onChange={event => update([...editions, event.target.value])}>
          <option value="" disabled>+ Add translation</option>
          {available.map(key => <option key={key} value={key}>{editionLabel(key)}</option>)}
        </select>}
      </section>;
    })}
  </>;
}

function PlaybackPreview({ schedule, previewDate, onDate, pending }) {
  const [all, setAll] = useState(false);
  const byUid = new Map(schedule.items.map(item => [item.uid, item]));
  const queue = schedule.queue.map(uid => byUid.get(uid)).filter(Boolean);
  return <section aria-label="Playback preview">
    <h3>Playback preview</h3>
    <Group gap="xs">
      <input aria-label="Preview date" type="date" value={previewDate || schedule.today}
        onChange={event => { if (event.target.validity.valid) onDate(event.target.value); }} />
      {previewDate && <Button variant="subtle" size="compact-sm" onClick={() => onDate('')}>Today</Button>}
    </Group>
    <div aria-live="polite">
      {pending ? <p>Checking schedule…</p> : <>
        <p>{queue.length} queued · {schedule.items.filter(x => x.status === 'missed').length} missed · {schedule.items.filter(x => x.complete).length} complete</p>
        <ol>
          {queue.slice(0, all ? undefined : 4).map(item => <li key={item.uid}>
            {item.title} · {editionLabel(item.version)}
            <small>{item.status === 'missed' ? 'Catch up' : 'Current'}</small>
          </li>)}
        </ol>
        {queue.length > 4 && <Button variant="subtle" size="compact-sm" aria-expanded={all}
          onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all ' + queue.length}</Button>}
      </>}
    </div>
  </section>;
}

export default function ScriptureSchedule({ schedule, edit, dirty, openYaml, openStandard, pending, saving, previewDate, onDate }) {
  const [search, setSearch] = useState('');
  const [pastOpen, setPastOpen] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const refs = useRef(new Map());
  const settings = useRef(null);
  const main = useRef(null);
  const locked = pending || saving;
  const query = search.trim().toLowerCase();
  const groups = useMemo(() => groupedWeeks(schedule.items), [schedule]);
  const weeks = query ? groups.filter(w => w.items.some(x => x.title.toLowerCase().includes(query))) : groups;
  const past = weeks.filter(w => w.end < schedule.today);
  const upcoming = weeks.filter(w => w.end >= schedule.today);
  const months = [...new Set(groups.map(w => w.start.slice(0, 7)))];
  const current = week => week.start <= schedule.today && week.end >= schedule.today;

  function onActions(event, item, week) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget.closest('.reading-row').querySelector('button');
    const rect = button.getBoundingClientRect();
    // A menu that flips upward must clear the trigger. Otherwise a second
    // tap on the ellipsis activates the last action in the flipped menu.
    const anchor = { x: Math.max(8, rect.left - 236), y: rect.bottom };
    const at = event.type === 'contextmenu' && event.clientX
      ? { x: event.clientX, y: event.clientY } : anchor;
    const index = week.items.indexOf(item);
    const neighbors = week.items.filter(x => x.sectionIndex === item.sectionIndex);
    const show = action => () => setDialog({ action, item, week });
    const reorder = (label, target, after) => ({
      label, disabled: locked || !canMove(item, target),
      onSelect: () => edit({ uid: item.uid, target: target.uid, after }),
    });
    setMenu({ at, button, items: [
      { title: item.title },
      reorder('Move up', week.items[index - 1], false),
      reorder('Move down', week.items[index + 1], true),
      reorder('Move to top', neighbors[0], false),
      { label: 'Move to week…', disabled: locked || !groups.some(w => w !== week && canMove(item, w.items.at(-1))), onSelect: show('Move to week') },
      { label: 'Edit dates…', disabled: locked, onSelect: show('Edit dates') },
      { label: item.hold ? 'Resume' : 'Hold', disabled: locked || item.inheritedHold, onSelect: () => edit({ uid: item.uid, hold: !item.hold }) },
      'divider',
      { label: 'View progress', onSelect: show('Progress') },
      { label: 'Open in list editor', disabled: dirty || locked, onSelect: () => openStandard(item.uid) },
    ] });
  }

  function jump(week) {
    if (!week) return;
    setSearch('');
    setPastOpen(week.end < schedule.today);
    setExpanded({ ...expanded, [week.key]: true });
    requestAnimationFrame(() => refs.current.get(week.key)?.scrollIntoView({ block: 'center' }));
  }

  function windows(list) {
    return list.map((w, i) => <React.Fragment key={w.key}>
      {w.start.slice(0, 7) !== list[i - 1]?.start.slice(0, 7) && <h3>{monthTitle(w.start)}</h3>}
      <Week week={w} current={current(w)} {...{ query, onActions, edit, locked }}
        rootRef={element => {
          if (element) refs.current.set(w.key, element);
          else refs.current.delete(w.key);
        }}
        expanded={expanded[w.key]} toggle={() => setExpanded({ ...expanded, [w.key]: !(expanded[w.key] ?? (current(w) || !!query)) })} />
    </React.Fragment>);
  }

  return <>
    <header className="ds-page-header" ref={main} tabIndex={-1}>
      <h1 className="ds-page-title">{schedule.title}</h1>
      <TextInput type="search" leftSection={<IconSearch size={16} />} placeholder="Search readings"
        aria-label="Search readings" value={search} onChange={event => { setSearch(event.target.value); setExpanded({}); }} />
    </header>
    <Group className="watchlist-tools" gap="xs">
      <strong>Schedule</strong>
      <Button variant="subtle" disabled={dirty || locked} onClick={() => openStandard(null)}>List editor</Button>
      <Button variant="subtle" disabled={dirty || locked} onClick={openYaml}>Edit YAML</Button>
    </Group>
    <div className="schedule-layout">
      <div>
        <Group className="schedule-navigation" gap="sm">
          <Button className="schedule-jump" variant="subtle" onClick={() => settings.current.focus()}>Playback</Button>
          <select aria-label="Jump to month" value="" onChange={event => jump(groups.find(w => w.start.startsWith(event.target.value)))}>
            <option value="" disabled>Jump to month</option>
            {months.map(m => <option key={m} value={m}>{monthTitle(m + '-01')}</option>)}
          </select>
          <Button variant="subtle" onClick={() => jump(groups.find(current) || upcoming[0] || past.at(-1))}>
            {previewDate ? 'Preview week' : 'Today'}
          </Button>
        </Group>
        {!weeks.length ? <p role="status">No matching readings.</p> : <>
          {!!past.length && <div className="reading-past">
            <div className="reading-summary">
              <button type="button" className="reading-window" aria-expanded={pastOpen || !!query}
                onClick={() => setPastOpen(!pastOpen)} disabled={!!query}>
                <strong>Past weeks · {past.length}</strong>
              </button>
              <small>{past.flatMap(w => w.items).filter(item => !item.complete).length} unfinished</small>
            </div>
            {(pastOpen || query) && windows(past)}
          </div>}
          {!query && !groups.some(current) && <p>{upcoming.length ? 'No readings scheduled for this date.' : 'This schedule has ended.'}</p>}
          {windows(upcoming)}
        </>}
      </div>
      <aside ref={settings} tabIndex={-1}>
        <Button className="schedule-jump" variant="subtle" onClick={() => main.current.focus()}>Back to schedule</Button>
        <PlaybackPreview {...{ schedule, previewDate, onDate, pending }} />
        <fieldset disabled={locked}>
          <TranslationOrder {...{ schedule, edit }} />
          <label className="watchlist-field">Default view
            <select value={schedule.presentation || 'auto'} onChange={e => edit({ metadata: 'presentation', value: e.target.value })}>
              <option value="auto">Automatic</option>
              <option value="scripture">Scripture schedule</option>
              <option value="standard">List editor</option>
            </select>
          </label>
        </fieldset>
      </aside>
    </div>
    {menu && <ContextMenu at={menu.at} items={menu.items} onClose={() => {
      menu.button.focus({ preventScroll: true });
      setMenu(null);
    }} />}
    {dialog && <ReadingDialog {...dialog} weeks={groups} onEdit={edit} onClose={() => setDialog(null)} />}
  </>;
}
