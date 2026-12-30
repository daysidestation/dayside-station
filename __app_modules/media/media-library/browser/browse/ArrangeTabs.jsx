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
import { ChoiceField, NameField, ShownField } from './ArrangeFields.jsx';
import { OrderList, OrderRow } from './ArrangeOrder.jsx';
import { RATIO, framesOf } from './shelfFit.js';
import { coverUrl, howMany } from './CoverShelf.jsx';
import { whenWords } from './arrangeDates.js';
import { addTab, deleteDisplay, isUnnamed, makeDisplay, moveDisplay, moveTab, putOn, removeTab, renameTab, showTab, takeOff } from './arrangeEdits.js';
import { FOR_WHOM } from './displaysMemory.js';

const MINI_H = 42;
const MINI_W = 90;

const tabFacts = (tab) => [`${tab.displays.length} display${tab.displays.length === 1 ? '' : 's'}`, whenWords(tab)].filter(Boolean).join(' · ');
export const displayFacts = (display) => [display.total === null ? 'Being read' : display.total ? howMany(display.total) : 'Nothing in it yet, so not shown', whenWords(display)].filter(Boolean).join(' · ');

/** The same in a list that holds the household's and this person's own: those say so. */
export const factsAndWhose = (display) => [display.mine && FOR_WHOM.mine, displayFacts(display)].filter(Boolean).join(' · ');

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

/** `tab`: null for one that stands on no tab now. */
function DisplayRow({ display, tab, at, last, wide, selected, onOpen, run }) {
  const waiting = isUnnamed(display.id);
  const Words = onOpen ? PlainButton : 'span';
  return (
    <OrderRow id={display.id} name={display.name} fixed={!wide || waiting || !tab} className="arrange-display" data-selected={selected || undefined} data-testid={`arrange-display-${display.id}`}>
      {(grip) => (
        <>
          {wide && tab && grip}
          <Words className="arrange-display__open" {...(onOpen && { onClick: () => onOpen(display.id), disabled: waiting, 'aria-current': selected || undefined })}>
            <Minis titles={display.titles} />
            <span className="arrange-display__words">
              <span className="arrange-display__name">{display.name}</span>
              <span className="arrange-facts">{(tab ? displayFacts : factsAndWhose)(display)}</span>
            </span>
          </Words>
          {!waiting && (
            <RowMenu name={display.name} at={at} last={last} onMove={tab && ((from, to) => run(moveDisplay(display, tab, from, to)))}>
              {tab && <Menu.Item onClick={() => run(takeOff(display, tab))}>Take off {tab.name}<span className="arrange-menu-note">The display is kept</span></Menu.Item>}
              {tab && <Menu.Divider />}
              <Menu.Item onClick={() => run(deleteDisplay(display))}>Delete this display<span className="arrange-menu-note">{display.mine ? 'Off every tab. Its titles stay in the library' : 'Off every tab. What fills it is kept'}</span></Menu.Item>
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

/** Who a new one is for: `kinds` of `house` and `mine`, the first until another is chosen. It does not change once it is made. */
export function useForWhom(kinds) {
  const [chosen, setChosen] = useState(null);
  const kind = kinds.includes(chosen) ? chosen : kinds[0];
  const field = kinds.length > 1
    ? <ChoiceField label="For" value={kind} choices={kinds.map((each) => [each, FOR_WHOM[each]])} onSave={setChosen} />
    : kind === 'mine' && <p className="arrange-facts">{FOR_WHOM.mine}</p>;
  return { kind, field };
}

/** `work` for an answer that comes later: nothing once this part of the page is gone. */
function useWhileHere(work) {
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return (answer) => { if (here.current) work?.(answer); };
}

/** `sides`: `{house, mine}`, each `{tab, displays, run}` where something can be put on this tab; null where not. */
function AddDisplay({ name, sides, onMade }) {
  const made = useWhileHere(({ id }) => onMade?.(id));
  const [open, setOpen] = useState(false);
  const { kind, field } = useForWhom(Object.keys(FOR_WHOM).filter((each) => sides[each]));
  const others = Object.values(sides).filter(Boolean).flatMap(({ tab, displays, run }) => displays
    .filter(({ id }) => !tab.displays.includes(id) && !isUnnamed(id)).map((display) => ({ display, put: () => run(putOn(display, tab)) })));
  const make = (words) => { setOpen(false); sides[kind].run(makeDisplay(words, sides[kind].tab), made); };
  return (
    <>
      <PlainButton className="arrange-act" onClick={() => setOpen(true)}><IconPlus size={18} stroke={1.6} aria-hidden />Add a display</PlainButton>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Add to ${name}`}>
        <NewName label="New display" action="Make it" onName={make} />
        {field && <div className="arrange-for">{field}</div>}
        {others.length > 0 && (
          <ul className="arrange-others" aria-label="Displays not on this tab">
            {others.map(({ display, put }) => (
              <li key={display.id}>
                <PlainButton className="arrange-display__open" onClick={() => { setOpen(false); put(); }}>
                  <Minis titles={display.titles} />
                  <span className="arrange-display__words"><span className="arrange-display__name">{display.name}</span><span className="arrange-facts">{factsAndWhose(display)}</span></span>
                </PlainButton>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </>
  );
}

/** What stands on a tab of the household's displays, or of this person's own. */
function Standing({ side, label, wide, selected, onDisplay }) {
  const { tab, displays, run } = side;
  const byId = new Map(displays.map((display) => [display.id, display]));
  const shown = tab.displays.map((id) => byId.get(id)).filter(Boolean);
  if (!shown.length) return null;
  return (
    <OrderList className="arrange-displays" label={label} ids={shown.map(({ id }) => id)} nameOf={(id) => byId.get(id)?.name ?? ''}
      onMove={(id, from, to) => run(moveDisplay(byId.get(id), tab, from, to))}>
      {shown.map((display, i) => (
        <DisplayRow key={display.id} display={display} tab={tab} at={i} last={shown.length - 1} wide={wide} selected={display.id === selected} onOpen={onDisplay} run={run} />
      ))}
    </OrderList>
  );
}

/** `group`: the tabs it moves among, `{tabs, from, run}`; null for one of the household's that this person may not change. */
function OpenTab({ tab, sides, group, today, wide, selected, onDisplay, onRemoved }) {
  const { house, mine } = sides;
  const at = group?.tabs.findIndex(({ id }) => id === tab.id);
  const move = (to) => (event) => {
    const button = event.currentTarget;
    group.run(moveTab(tab, group.from + at, group.from + to));
    requestAnimationFrame(() => button.focus({ preventScroll: true }));
  };
  const last = at === group?.tabs.length - 1;
  return (
    <div className="arrange-tab__in">
      {house && <Standing side={house} label={`Displays on ${tab.name}`} wide={wide} selected={selected} onDisplay={onDisplay} />}
      {house && mine?.tab.displays.length > 0 && <p className="arrange-facts arrange-whose">{FOR_WHOM.mine}</p>}
      {mine && <Standing side={mine} label={house ? `Only for me on ${tab.name}` : `Displays on ${tab.name}`} wide={wide} selected={selected} onDisplay={onDisplay} />}
      <AddDisplay name={tab.name} sides={sides} onMade={onDisplay} />
      {group && (
        <>
          <div className="arrange-tab__set" role="group" aria-label={`The tab ${tab.name}`}>
            <NameField label="Tab name" value={tab.name} onSave={(name) => group.run(renameTab(tab, name))} />
            <ShownField up={tab.up} hidden={tab.hidden} mayHide today={today} onSave={(when) => group.run(showTab(tab, when))} />
          </div>
          <div className="arrange-tab__acts">
            {/* aria-disabled and not disabled, so the button that was pressed keeps the focus at the end. */}
            <PlainButton className="arrange-act" aria-disabled={at === 0 || undefined} aria-label={`Move ${tab.name} up`} onClick={at === 0 ? undefined : move(at - 1)}>Move up</PlainButton>
            <PlainButton className="arrange-act" aria-disabled={last || undefined} aria-label={`Move ${tab.name} down`} onClick={last ? undefined : move(at + 1)}>Move down</PlainButton>
            <PlainButton className="arrange-act" onClick={() => { group.run(removeTab(tab)); onRemoved(); }}>Remove tab</PlainButton>
          </div>
        </>
      )}
    </div>
  );
}

/** `sides`: `{house, mine}`, each with its `run`, or null. */
function AddTab({ sides, onAdded }) {
  const added = useWhileHere(onAdded);
  const [open, setOpen] = useState(false);
  const { kind, field } = useForWhom(Object.keys(FOR_WHOM).filter((each) => sides[each]));
  return (
    <>
      <Button className="arrange-add-tab" variant="secondary" density="compact" onClick={() => setOpen(true)}><IconPlus size={18} stroke={1.6} aria-hidden />Add a tab</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Add a tab">
        <NewName label="Name" action="Add it" onName={(name) => { setOpen(false); sides[kind].run(addTab(name, kind === 'mine' ? { mine: true } : {}), added); }} />
        {field && <div className="arrange-for">{field}</div>}
      </Sheet>
    </>
  );
}

/** One list of tabs, whose rows move among themselves only. */
function TabGroup({ tabs, group, label, wide, open, onOpen, children }) {
  return (
    <OrderList className="arrange-tabs" label={label} ids={tabs.map(({ id }) => id)} nameOf={(id) => tabs.find((tab) => tab.id === id)?.name ?? ''}
      onMove={(id, from, to) => group?.run(moveTab(tabs[from], group.from + from, group.from + to))}>
      {tabs.map((tab) => {
        const waiting = isUnnamed(tab.id);
        const isOpen = tab.id === open && !waiting;
        const Chevron = isOpen ? IconChevronDown : IconChevronRight;
        return (
          <OrderRow key={tab.id} id={tab.id} name={tab.name} fixed={!wide || waiting || !group} className="arrange-tab" data-testid={`arrange-tab-${tab.id}`}>
            {(grip) => (
              <>
                <div className="arrange-tab__head">
                  {wide && group && grip}
                  <PlainButton className="arrange-tab__open" aria-expanded={isOpen} disabled={waiting} onClick={() => onOpen(isOpen ? null : tab.id)}>
                    <span className="arrange-tab__name">{tab.name}</span>
                    <span className="arrange-facts">{tabFacts(tab)}</span>
                    <Chevron size={18} stroke={1.6} aria-hidden />
                  </PlainButton>
                </div>
                {isOpen && children(tab)}
              </>
            )}
          </OrderRow>
        );
      })}
    </OrderList>
  );
}

/**
 * The household's tabs, then this person's own, then what of theirs stands on no tab now.
 * @param {{all: Object, house: Object|null, mine: Object|null, open: string|null, onOpen: (id: string|null) => void, wide: boolean, selected?: string|null, onDisplay?: (id: string) => void}} props
 *   `all`: the arrangement as it shall be; `house`, `mine`: where a change to each goes (useArrange.js), null where there
 *   is none; `wide`: there is room and a pointer for grips
 */
export function ArrangeTabs({ all, house: ofHouse, mine: ofMine, open, onOpen, wide, selected = null, onDisplay }) {
  const list = useRef(null);
  const house = ofHouse?.all ? ofHouse : null;
  const mine = ofMine?.all ? ofMine : null;
  const known = new Set(all.tabs.map(({ id }) => id));
  // The button that removed a tab goes with it: the focus goes to the tab in its place.
  const left = useRef(null);
  useLayoutEffect(() => {
    if (!left.current || known.has(left.current.id)) return;
    const heads = list.current.querySelectorAll('.arrange-tab__open');
    heads[Math.min(left.current.at, heads.length - 1)]?.focus({ preventScroll: true });
    left.current = null;
  });
  const shared = all.tabs.filter((tab) => !tab.mine);
  const own = all.tabs.filter((tab) => tab.mine);
  const groups = { house: house && { tabs: shared, from: 0, run: house.run }, mine: mine && { tabs: own, from: mine.all.tabs.length - own.length, run: mine.run } };
  /** One side as it is on a tab: null where nothing of it can stand there. */
  const sideOn = (side, { id }) => {
    const tab = side?.all.tabs.find((each) => each.id === id);
    return tab ? { tab, displays: side === mine ? all.displays.filter((display) => display.mine) : side.all.displays, run: side.run } : null;
  };
  const opened = (group) => (tab) => (
    <OpenTab key={tab.id} tab={tab} sides={{ house: sideOn(house, tab), mine: sideOn(mine, tab) }} group={group} today={all.date} wide={wide} selected={selected} onDisplay={onDisplay}
      onRemoved={() => { left.current = { id: tab.id, at: all.tabs.findIndex(({ id }) => id === tab.id) }; onOpen(null); }} />
  );
  const row = { wide, open, onOpen };
  return (
    <div ref={list} className="arrange-list">
      <TabGroup {...row} tabs={shared} group={groups.house} label="Tabs">{opened(groups.house)}</TabGroup>
      {own.length > 0 && (
        <section aria-label="Tabs only for me">
          <h2 className="arrange-part">{FOR_WHOM.mine}</h2>
          <TabGroup {...row} tabs={own} group={groups.mine} label="Tabs only for me">{opened(groups.mine)}</TabGroup>
        </section>
      )}
      {!all.tabs.length && <p className="arrange-facts">There is no tab yet. Add one, and put displays on it.</p>}
      <AddTab sides={{ house, mine }} onAdded={({ tabs }) => { const added = tabs.find(({ id }) => !known.has(id)); if (added) onOpen(added.id); }} />
      {all.nowhere.length > 0 && (
        <section aria-label="Not on a tab now">
          <h2 className="arrange-part">Not on a tab now</h2>
          <OrderList className="arrange-loose" label="Displays not on a tab now" ids={all.nowhere.map(({ id }) => id)} nameOf={() => ''} onMove={() => {}}>
            {all.nowhere.map((display) => <DisplayRow key={display.id} display={display} tab={null} wide={wide} selected={display.id === selected} onOpen={onDisplay} run={mine.run} />)}
          </OrderList>
        </section>
      )}
    </div>
  );
}

export default ArrangeTabs;
