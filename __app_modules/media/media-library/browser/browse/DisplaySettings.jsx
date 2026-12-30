// browse/DisplaySettings.jsx
// The right side of Arrange (a page of its own on a phone): one display as it looks now,
// what it is called, what fills it, when it changes and is shown, and its titles in order.
import React, { useEffect, useState } from 'react';
import { Menu } from '@mantine/core';
import { IconPin, IconPinFilled, IconX } from '@tabler/icons-react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { ChoiceField, Field, NameField, ShownField } from './ArrangeFields.jsx';
import { OrderList, OrderRow } from './ArrangeOrder.jsx';
import { RowMenu } from './ArrangeTabs.jsx';
import { RATIO, framesOf } from './shelfFit.js';
import { CoverRowsShape, OneShelf, coverUrl, underTitle } from './CoverShelf.jsx';
import { isUnnamed, leaveOut, moveTitle, pinTitle, putBack, putOn, renameDisplay, setRows, setTurn, showDisplay, takeLine, takeOff, unpinTitle } from './arrangeEdits.js';
import { lineWords } from './displayLines.js';
import { MOST_TITLES, useDisplaySettings } from './useArrange.js';
import { useOpenTitle } from './useOpenTitle.js';

const FIRST = 6;
const COVER_H = 44;
const TURNS = [['never', 'Never'], ['daily', 'Every day'], ['weekly', 'Every Monday']];

function Lines({ settings, run }) {
  return (
    <Field label="Filled with" wide>
      {settings.lines.length > 0 ? (
        <ul className="arrange-lines">
          {settings.lines.map((line) => {
            const { name, facts } = lineWords(line);
            return (
              <li key={JSON.stringify(line.line)}>
                <span className="arrange-display__words"><span className="arrange-display__name">{name}</span><span className="arrange-facts">{facts}</span></span>
                <PlainButton className="arrange-more" aria-label={`Take out ${name}`} onClick={() => run(takeLine(settings, line, name))}><IconX size={18} stroke={1.6} aria-hidden /></PlainButton>
              </li>
            );
          })}
        </ul>
      ) : <span className="arrange-facts arrange-field__none">{settings.pins.length ? 'Only the titles pinned here' : 'Nothing yet'}</span>}
    </Field>
  );
}

function OnTabs({ display, tabs, run }) {
  return (
    <div className="arrange-field arrange-field--checks" data-wide role="group" aria-label="On tabs">
      <span className="arrange-field__name" aria-hidden="true">On tabs</span>
      <div className="arrange-checks">
        {tabs.map((tab) => (
          <label key={tab.id}>
            <input type="checkbox" checked={tab.displays.includes(display.id)} disabled={isUnnamed(tab.id)}
              onChange={({ target }) => run(target.checked ? putOn(display, tab) : takeOff(display, tab))} />
            <span>{tab.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** `last`: the place of the last pinned title. Only pinned ones have a place by hand, so only they move. */
function TitleRow({ title, frame, at, last, wide, pinned, settings, onMove, run }) {
  const name = title.title ?? 'Untitled';
  const url = coverUrl(title, frame, COVER_H);
  const under = underTitle(title);
  const Pin = pinned ? IconPinFilled : IconPin;
  return (
    <OrderRow id={title.id} name={name} fixed={!wide} className="arrange-title">
      {(grip) => (
        <>
          {wide && grip}
          <span className="arrange-title__at">{at + 1}</span>
          <span className="arrange-title__cover" aria-hidden="true">{url && <img src={url} alt="" loading="lazy" decoding="async" draggable={false} style={{ height: Math.min(COVER_H, COVER_H / RATIO[frame]), width: Math.min(COVER_H, COVER_H * RATIO[frame]) }} />}</span>
          <span className="arrange-display__words"><span className="arrange-display__name">{name}</span>{under && <span className="arrange-facts">{under}</span>}</span>
          <PlainButton className="arrange-more arrange-pin" aria-pressed={pinned} aria-label={`Keep ${name} at the front`}
            onClick={() => run(pinned ? unpinTitle(settings, title) : pinTitle(settings, title))}><Pin size={20} stroke={1.6} aria-hidden /></PlainButton>
          <RowMenu name={name} at={at} last={last} onMove={pinned ? onMove : null}>
            {!pinned && <Menu.Item onClick={() => run(pinTitle(settings, title))}>Pin to the front</Menu.Item>}
            <Menu.Item onClick={() => run(leaveOut(settings, title))}>Take out of this display<span className="arrange-menu-note">You can put it back later</span></Menu.Item>
          </RowMenu>
        </>
      )}
    </OrderRow>
  );
}

function Titles({ settings, wide, full, onFull, run }) {
  const { titles, pins, total } = settings;
  const frames = framesOf(titles);
  const held = titles.filter(({ id }) => pins.includes(id)).length;
  const shown = full ? titles : titles.slice(0, FIRST);
  const back = (title) => run(putBack(settings, title), (answer) => {
    // It stood here only by its pin, so nothing else brings it back.
    if (answer.total === answer.titles.length && !answer.titles.some(({ id }) => id === title.id)) run(pinTitle(settings, title));
  });
  return (
    <div className="arrange-titles">
      <h3>Titles</h3>
      {titles.length > 1 && <p className="arrange-facts">Pinned titles stand first, in the order you give them.</p>}
      {shown.length > 0 ? (
        <OrderList label={`Titles of ${settings.name}`} ids={shown.map(({ id }) => id)} nameOf={(id) => titles.find((title) => title.id === id)?.title ?? 'Untitled'}
          onMove={(id, from, to) => run(moveTitle(settings, titles[from], from, to))}>
          {shown.map((title, i) => (
            <TitleRow key={title.id} title={title} frame={frames[i]} at={i} last={held - 1} wide={wide} pinned={pins.includes(title.id)} settings={settings} run={run}
              onMove={(from, to) => { if (to >= shown.length) onFull(); run(moveTitle(settings, title, from, to)); }} />
          ))}
        </OrderList>
      ) : <p className="arrange-facts">There is nothing on this display.</p>}
      {!full && total > FIRST && <PlainButton className="arrange-act" onClick={onFull}>Show all {total}</PlainButton>}
      {full && total > titles.length && <p className="arrange-facts">{titles.length < MOST_TITLES ? 'The rest are on their way.' : `The first ${MOST_TITLES} of ${total}.`}</p>}
      {settings.leaveOut.length > 0 && (
        <>
          <h3>Left out</h3>
          <ul className="arrange-left-out">
            {settings.leaveOut.map((title) => {
              const name = title.title ?? 'A title no longer in the library';
              return <li key={title.id}><span>{name}</span><PlainButton className="arrange-act" aria-label={`Put ${name} back`} onClick={() => back(title)}>Put back</PlainButton></li>;
            })}
          </ul>
        </>
      )}
    </div>
  );
}

const Shape = () => (
  <div aria-hidden="true">
    <CoverRowsShape rows={1} />
    <div className="arrange-settings__parts"><div>{['Name', 'Filled with', 'Changes', 'Rows', 'Shown'].map((name) => <div key={name} className="arrange-field"><SkeletonText width="24ch" /></div>)}</div></div>
  </div>
);

/** @param {{visit: Object, display: Object, all: Object, edits: Object[], wide: boolean, run: Function, as?: 'h1'|'h2', beside?: React.ReactNode}} props `display`: as it is in the list; `beside`: next to its name */
export function DisplaySettings({ visit, display, all, edits, wide, run: save, as: Heading = 'h2', beside = null }) {
  const [full, setFull] = useState(false);
  const { settings, take, outcome, refreshFailed, retry } = useDisplaySettings(visit, display.id, { edits, full });
  const openTitle = useOpenTitle();
  const run = (edit, then) => save({ ...edit, take }, then);
  const { name } = settings ?? display;
  useEffect(() => { visit.keepName(display.id, name); }, [display.id, name, visit]);
  return (
    <section className="arrange-settings" aria-label={name} data-testid="arrange-settings">
      <div className="arrange-head"><Heading className="arrange-settings__name">{name}</Heading>{beside}</div>
      <DataSlot name={name} outcome={outcome} placeholder={Shape} onRetry={retry} refreshFailed={refreshFailed}>
        {settings && (
          <>
            <OneShelf titles={settings.titles} rows={settings.rows} onTitle={(title, position) => openTitle(title, { display: display.id, position })} />
            <div className="arrange-settings__parts">
              <div className="arrange-settings__fields">
                <NameField label="Name" value={settings.name} onSave={(next) => run(renameDisplay(settings, next))} />
                <Lines settings={settings} run={run} />
                <ChoiceField label="Changes" value={settings.turn} choices={TURNS} onSave={(turn) => run(setTurn(settings, turn))} />
                <ChoiceField label="Rows" value={String(settings.rows)} choices={[['1', 'One'], ['2', 'Two']]} onSave={(rows) => run(setRows(settings, Number(rows)))} />
                <ShownField up={settings.up} today={all.date} onSave={({ up }) => run(showDisplay(settings, up))} />
                <OnTabs display={display} tabs={all.tabs} run={save} />
              </div>
              <Titles settings={settings} wide={wide} full={full} onFull={() => setFull(true)} run={run} />
            </div>
          </>
        )}
      </DataSlot>
    </section>
  );
}

export default DisplaySettings;
