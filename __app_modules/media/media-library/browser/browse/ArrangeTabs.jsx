// browse/ArrangeTabs.jsx
// The left side of Arrange: every tab, hidden and out of date too. One is open in its
// place, with its displays, its name and when it is shown.
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Menu } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconDotsVertical, IconPlus } from '@tabler/icons-react';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { NameField, ShownField } from './ArrangeFields.jsx';
import { OrderList, OrderRow } from './ArrangeOrder.jsx';
import { RATIO, framesOf } from './shelfFit.js';
import { coverUrl, howMany } from './CoverShelf.jsx';
import { whenWords } from './arrangeDates.js';
import { addTab, deleteDisplay, isUnnamed, makeDisplay, moveDisplay, moveTab, putOn, removeTab, renameTab, showTab, takeOff } from './arrangeEdits.js';

const MINI_H = 42;
const MINI_W = 90;

const tabFacts = (tab) => [`${tab.displays.length} display${tab.displays.length === 1 ? '' : 's'}`, whenWords(tab)].filter(Boolean).join(' · ');
export const displayFacts = (display) => [display.total === null ? 'Being read' : display.total ? howMany(display.total) : 'Nothing in it yet, so not shown', whenWords(display)].filter(Boolean).join(' · ');

/** The first few covers of a display, whole, on a shelf's edge. */
function Minis({ titles }) {
  const frames = framesOf(titles);
  let left = MINI_W;
  const shown = titles.filter((_, i) => { left -= RATIO[frames[i]] * MINI_H + 2; return i === 0 || left >= 0; });
  return (
    <span className="arrange-minis" aria-hidden="true">
      {shown.map((title, i) => {
        const url = coverUrl(title, frames[i], MINI_H);
        return <span key={title.id} style={{ width: RATIO[frames[i]] * MINI_H }}>{url && <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />}</span>;
      })}
    </span>
  );
}

/** The menu of a row, with Move up and Move down first where it can move. Focus stays on it when the row has moved. */
export function RowMenu({ name, at, last, onMove, children }) {
  const trigger = useRef(null);
  const move = (to) => {
    onMove(at, to);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  return (
    <ActionMenu withinPortal position="bottom-end"
      trigger={<PlainButton ref={trigger} className="arrange-more" aria-label={`More for ${name}`}><IconDotsVertical size={20} stroke={1.6} aria-hidden /></PlainButton>}>
      {onMove && <Menu.Item disabled={at === 0} onClick={() => move(at - 1)}>Move up</Menu.Item>}
      {onMove && <Menu.Item disabled={at === last} onClick={() => move(at + 1)}>Move down</Menu.Item>}
      {children}
    </ActionMenu>
  );
}

function DisplayRow({ display, tab, at, last, wide, selected, onOpen, run }) {
  const waiting = isUnnamed(display.id);
  const Words = onOpen ? PlainButton : 'span';
  return (
    <OrderRow id={display.id} name={display.name} fixed={!wide || waiting} className="arrange-display" data-selected={selected || undefined} data-testid={`arrange-display-${display.id}`}>
      {(grip) => (
        <>
          {wide && grip}
          <Words className="arrange-display__open" {...(onOpen && { onClick: () => onOpen(display.id), disabled: waiting, 'aria-current': selected || undefined })}>
            <Minis titles={display.titles} />
            <span className="arrange-display__words">
              <span className="arrange-display__name">{display.name}</span>
              <span className="arrange-facts">{displayFacts(display)}</span>
            </span>
          </Words>
          {!waiting && (
            <RowMenu name={display.name} at={at} last={last} onMove={(from, to) => run(moveDisplay(display, tab, from, to))}>
              <Menu.Item onClick={() => run(takeOff(display, tab))}>Take off {tab.name}<span className="arrange-menu-note">The display is kept</span></Menu.Item>
              <Menu.Divider />
              <Menu.Item onClick={() => run(deleteDisplay(display))}>Delete this display<span className="arrange-menu-note">Off every tab. What fills it is kept</span></Menu.Item>
            </RowMenu>
          )}
        </>
      )}
    </OrderRow>
  );
}

/** A name and the button that uses it. */
export function NewName({ label, action, onName }) {
  const id = useId();
  const [name, setName] = useState('');
  return (
    <form className="arrange-new" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onName(name.trim()); }}>
      <label htmlFor={id}>{label}</label>
      <input id={id} className="arrange-input" type="text" autoComplete="off" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
      <Button type="submit" variant="secondary" density="compact" disabled={!name.trim()}>{action}</Button>
    </form>
  );
}

/** `work` for an answer that comes later: nothing once this part of the page is gone. */
function useWhileHere(work) {
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return (answer) => { if (here.current) work?.(answer); };
}

function AddDisplay({ tab, displays, run, onMade }) {
  const made = useWhileHere(({ id }) => onMade?.(id));
  const [open, setOpen] = useState(false);
  const others = displays.filter(({ id }) => !tab.displays.includes(id) && !isUnnamed(id));
  const add = (edit, then) => { setOpen(false); run(edit, then); };
  return (
    <>
      <PlainButton className="arrange-act" onClick={() => setOpen(true)}><IconPlus size={18} stroke={1.6} aria-hidden />Add a display</PlainButton>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Add to ${tab.name}`}>
        <NewName label="New display" action="Make it" onName={(name) => add(makeDisplay(name, tab), made)} />
        {others.length > 0 && (
          <ul className="arrange-others" aria-label="Displays not on this tab">
            {others.map((display) => (
              <li key={display.id}>
                <PlainButton className="arrange-display__open" onClick={() => add(putOn(display, tab))}>
                  <Minis titles={display.titles} />
                  <span className="arrange-display__words"><span className="arrange-display__name">{display.name}</span><span className="arrange-facts">{displayFacts(display)}</span></span>
                </PlainButton>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </>
  );
}

function OpenTab({ tab, all, at, today, wide, selected, onDisplay, run, onRemoved }) {
  const byId = new Map(all.displays.map((display) => [display.id, display]));
  const shown = tab.displays.map((id) => byId.get(id)).filter(Boolean);
  const move = (to) => (event) => {
    const button = event.currentTarget;
    run(moveTab(tab, at, to));
    requestAnimationFrame(() => button.focus({ preventScroll: true }));
  };
  return (
    <div className="arrange-tab__in">
      {shown.length > 0 && (
        <OrderList className="arrange-displays" label={`Displays on ${tab.name}`} ids={shown.map(({ id }) => id)} nameOf={(id) => byId.get(id)?.name ?? ''}
          onMove={(id, from, to) => run(moveDisplay(byId.get(id), tab, from, to))}>
          {shown.map((display, i) => (
            <DisplayRow key={display.id} display={display} tab={tab} at={i} last={shown.length - 1} wide={wide} selected={display.id === selected} onOpen={onDisplay} run={run} />
          ))}
        </OrderList>
      )}
      <AddDisplay tab={tab} displays={all.displays} run={run} onMade={onDisplay} />
      <div className="arrange-tab__set" role="group" aria-label={`The tab ${tab.name}`}>
        <NameField label="Tab name" value={tab.name} onSave={(name) => run(renameTab(tab, name))} />
        <ShownField up={tab.up} hidden={tab.hidden} mayHide today={today} onSave={(when) => run(showTab(tab, when))} />
      </div>
      <div className="arrange-tab__acts">
        {/* aria-disabled and not disabled, so the button that was pressed keeps the focus at the end. */}
        <PlainButton className="arrange-act" aria-disabled={at === 0 || undefined} aria-label={`Move ${tab.name} up`} onClick={at === 0 ? undefined : move(at - 1)}>Move up</PlainButton>
        <PlainButton className="arrange-act" aria-disabled={at === all.tabs.length - 1 || undefined} aria-label={`Move ${tab.name} down`} onClick={at === all.tabs.length - 1 ? undefined : move(at + 1)}>Move down</PlainButton>
        <PlainButton className="arrange-act" onClick={() => { run(removeTab(tab)); onRemoved(); }}>Remove tab</PlainButton>
      </div>
    </div>
  );
}

function AddTab({ run, onAdded }) {
  const added = useWhileHere(onAdded);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className="arrange-add-tab" variant="secondary" density="compact" onClick={() => setOpen(true)}><IconPlus size={18} stroke={1.6} aria-hidden />Add a tab</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Add a tab">
        <NewName label="Name" action="Add it" onName={(name) => { setOpen(false); run(addTab(name), added); }} />
      </Sheet>
    </>
  );
}

/**
 * @param {{all: Object, open: string|null, onOpen: (id: string|null) => void, wide: boolean, selected?: string|null, onDisplay?: (id: string) => void, run: Function}} props
 *   `all`: the arrangement as it shall be; `wide`: there is room and a pointer for grips
 */
export function ArrangeTabs({ all, open, onOpen, wide, selected = null, onDisplay, run }) {
  const list = useRef(null);
  const known = new Set(all.tabs.map(({ id }) => id));
  // The button that removed a tab goes with it: the focus goes to the tab in its place.
  const left = useRef(null);
  useLayoutEffect(() => {
    if (!left.current || known.has(left.current.id)) return;
    const heads = list.current.querySelectorAll('.arrange-tab__open');
    heads[Math.min(left.current.at, heads.length - 1)]?.focus({ preventScroll: true });
    left.current = null;
  });
  return (
    <div ref={list} className="arrange-list">
      <OrderList className="arrange-tabs" label="Tabs" ids={all.tabs.map(({ id }) => id)} nameOf={(id) => all.tabs.find((tab) => tab.id === id)?.name ?? ''}
        onMove={(id, from, to) => run(moveTab(all.tabs[from], from, to))}>
        {all.tabs.map((tab, i) => {
          const waiting = isUnnamed(tab.id);
          const isOpen = tab.id === open && !waiting;
          const Chevron = isOpen ? IconChevronDown : IconChevronRight;
          return (
            <OrderRow key={tab.id} id={tab.id} name={tab.name} fixed={!wide || waiting} className="arrange-tab" data-testid={`arrange-tab-${tab.id}`}>
              {(grip) => (
                <>
                  <div className="arrange-tab__head">
                    {wide && grip}
                    <PlainButton className="arrange-tab__open" aria-expanded={isOpen} disabled={waiting} onClick={() => onOpen(isOpen ? null : tab.id)}>
                      <span className="arrange-tab__name">{tab.name}</span>
                      <span className="arrange-facts">{tabFacts(tab)}</span>
                      <Chevron size={18} stroke={1.6} aria-hidden />
                    </PlainButton>
                  </div>
                  {isOpen && (
                    <OpenTab key={tab.id} tab={tab} all={all} at={i} today={all.date} wide={wide} selected={selected} onDisplay={onDisplay} run={run}
                      onRemoved={() => { left.current = { id: tab.id, at: i }; onOpen(null); }} />
                  )}
                </>
              )}
            </OrderRow>
          );
        })}
      </OrderList>
      {!all.tabs.length && <p className="arrange-facts">There is no tab yet. Add one, and put displays on it.</p>}
      <AddTab run={run} onAdded={({ tabs }) => { const added = tabs.find(({ id }) => !known.has(id)); if (added) onOpen(added.id); }} />
    </div>
  );
}

export default ArrangeTabs;
