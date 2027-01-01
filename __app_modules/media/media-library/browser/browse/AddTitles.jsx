// browse/AddTitles.jsx
// "Add titles from" on Arrange: a collection, a series, a menu or one title by its name, through the
// Library's own search, or films by rule. What it brings is counted before it is added (GET display-lines).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconChevronLeft, IconPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui/Button.jsx';
import { ReadSlot } from '../shared/ReadSlot.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { isContainer } from '../../../../../__capabilities/content-catalog/browser/combobox-state.mjs';
import { useContentCombobox } from '../../../../../__capabilities/content-catalog/browser/picker-controller.mjs';
import { useHeldRows } from '../../../../../__capabilities/content-catalog/browser/search-status.mjs';
import { householdResourceLogger } from '../household/useHousehold.js';
import { displayTitle, resultSubtitle } from '../search/resultPresentation.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { ChoiceField } from './ArrangeFields.jsx';
import { SmallCover } from './CoverShelf.jsx';
import { addLine, addTitle, sameLine } from './arrangeEdits.js';
import { FILM_CHOICES, filmsLine, lineWords, linesOf, titleOf, howMany } from './displayLines.js';

const MOST_FOUND = 30;
const FEWEST_LETTERS = 2;
const SEARCH = Object.freeze({ value: '', onChange: () => {}, selectContainers: true, allowFreeform: false, logApp: 'media' });

/** The first control of a step has the focus when the step comes. */
function useFirst() {
  const first = useRef(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  return first;
}

const Wait = () => (
  <ul className="arrange-found" aria-hidden="true">
    {Array.from({ length: 4 }, (_, i) => <li key={i}><span className="arrange-title__cover" /><span className="arrange-display__words"><SkeletonText width="14ch" /><SkeletonText width="22ch" /></span></li>)}
  </ul>
);

/** Whether a title is on the display already: true, false, or null while the server is asked. It knows the whole order; the page has the first titles. */
function useThere(visit, settings, ids) {
  const [told, setTold] = useState({});
  const listed = settings.titles.length >= settings.total;
  const ask = listed ? [] : ids.filter((id) => !(id in told) && !settings.titles.some((title) => title.id === id));
  const { data, error } = useApiResource(ask.length ? visit.hasPath(settings.id, ask) : null, { label: 'media-display-has', logger: householdResourceLogger });
  useEffect(() => { if (data?.has) setTold((was) => ({ ...was, ...data.has })); }, [data]);
  const known = { ...told, ...data?.has };
  return (id) => settings.titles.some((title) => title.id === id) || (known[id] ?? (listed || error || data ? false : null));
}

function Found({ item, here, onFrom, onTitle }) {
  const title = titleOf(item);
  const holds = isContainer(item);
  return (
    <li data-held-row={item.id}>
      <PlainButton disabled={!holds && here !== false} onClick={() => (holds ? onFrom(item) : onTitle(title))}>
        <SmallCover title={title} />
        <span className="arrange-display__words"><span className="arrange-display__name">{title.title}</span><span className="arrange-facts">{!holds && here ? 'Already on this display' : resultSubtitle(item)}</span></span>
      </PlainButton>
    </li>
  );
}

function Find({ visit, settings, search, onFrom, onTitle, onRule }) {
  const first = useFirst();
  const { state: { search: words, results }, handleInput, searchSettled, streamError, retrySource } = search;
  const typed = words ?? '';
  const asked = typed.trim().length >= FEWEST_LETTERS;
  // What brings many titles stands before single ones.
  const found = useMemo(() => {
    const own = results.filter(({ id }) => typeof id === 'string' && id.includes(':'));
    return [...own.filter(isContainer), ...own.filter((item) => !isContainer(item))];
  }, [results]);
  // What comes later never moves a row under a hand.
  const { lists: [rows], handProps } = useHeldRows([found], typed);
  const shown = rows.slice(0, MOST_FOUND);
  const there = useThere(visit, settings, shown.filter((item) => !isContainer(item)).map(({ id }) => id));
  const outcome = dataOutcome({ data: rows.length || searchSettled ? rows : null, loading: !streamError, error: streamError });
  return (
    <>
      <input ref={first} data-autofocus className="arrange-input arrange-find" type="search" autoComplete="off" aria-label="Search the library"
        placeholder="A collection, series, menu or title" value={typed} onChange={(event) => handleInput(event.target.value)} />
      {asked ? (
        <ReadSlot componentId="AddTitles.Find" regionId="content" name="what was found" outcome={outcome} error={streamError} placeholder={Wait} onRetry={() => retrySource()}
          empty={<p className="arrange-facts">Nothing in the library is called that.</p>}>
          <ul className="arrange-found" aria-label="Found" {...handProps}>
            {shown.map((item) => <Found key={item.id} item={item} here={there(item.id)} onFrom={onFrom} onTitle={onTitle} />)}
          </ul>
          {rows.length > MOST_FOUND && <p className="arrange-facts">There is more. Type more of the name.</p>}
        </ReadSlot>
      ) : (
        <PlainButton className="arrange-act arrange-rule-open" onClick={onRule}>Films by rule<span className="arrange-facts">The newest, or not seen for years</span></PlainButton>
      )}
    </>
  );
}

const Back = React.forwardRef(function Back({ onClick }, ref) {
  return <PlainButton ref={ref} className="display-back" onClick={onClick}><IconChevronLeft size={18} stroke={1.6} aria-hidden />Search</PlainButton>;
});

/** What lines would bring: `{tried: one for each line, or null, outcome, error, retry}`. */
function useTried(visit, lines) {
  const read = useApiResource(visit.linesPath(lines), { swr: true, label: 'media-display-lines', logger: householdResourceLogger });
  return { tried: read.data?.lines ?? null, outcome: dataOutcome({ data: read.data, loading: read.loading, error: read.error }), error: read.error, retry: read.reload };
}

const NONE = 'There is nothing in it now';
/** How many titles a line brings, or why it cannot be added. */
const bringsWords = ({ tried, here }) => (here ? 'Already on this display' : tried.count === null ? 'It could not be read just now' : tried.count
  ? [howMany(tried.count), ...(tried.count > 1 ? [] : [tried.titles[0]?.title])].filter(Boolean).join(' · ') : NONE);

function From({ visit, settings, item, onBack, onLine, onTitle }) {
  const first = useFirst();
  const choices = useMemo(() => linesOf(item), [item]);
  const { tried, outcome, error, retry } = useTried(visit, choices.map(({ line }) => line));
  const there = useThere(visit, settings, choices.some(({ line }) => line.type === 'titles') ? [item.id] : []);
  const here = (line) => settings.lines.some((each) => sameLine(each.line, line)) || (line.type === 'titles' && there(item.id));
  const name = displayTitle(item);
  const add = ({ line }, i) => (line.type === 'titles' ? onTitle(tried[i].titles[0] ?? titleOf(item)) : onLine(tried[i]));
  const again = tried?.some(({ count }) => count === null);
  return (
    <>
      <Back ref={first} onClick={onBack} />
      <h4 className="arrange-from">{name}<span className="arrange-facts">{resultSubtitle(item)}</span></h4>
      <ReadSlot componentId="AddTitles.From" regionId="content" name={name} outcome={outcome} error={error} placeholder={Wait} onRetry={retry}>
        <ul className="arrange-found">
          {choices.map((choice, i) => tried && (
            <li key={choice.key}>
              <span className="arrange-display__words"><span className="arrange-display__name">{choice.name}</span><span className="arrange-facts">{bringsWords({ tried: tried[i], here: here(choice.line) })}</span></span>
              {tried[i].count > 0 && here(choice.line) === false && <Button variant="secondary" density="compact" aria-label={`Add ${choice.name.toLowerCase()}`} onClick={() => add(choice, i)}>Add</Button>}
            </li>
          ))}
        </ul>
        {again && <Button variant="secondary" density="compact" onClick={retry}>Try again</Button>}
      </ReadSlot>
    </>
  );
}

function Rule({ visit, settings, onBack, onLine }) {
  const first = useFirst();
  const read = useApiResource(visit.librariesPath, { swr: true, label: 'media-film-libraries', logger: householdResourceLogger });
  const libraries = read.data?.libraries ?? null;
  const [picked, setPicked] = useState({ library: null, which: FILM_CHOICES[1].key, ratings: [] });
  const from = libraries?.find(({ library }) => library === picked.library) ?? libraries?.[0];
  const set = (change) => setPicked((was) => ({ ...was, ...change }));
  return (
    <>
      <Back ref={first} onClick={onBack} />
      <ReadSlot componentId="AddTitles.Rule" regionId="content" name="the film libraries" outcome={dataOutcome({ data: libraries, loading: read.loading, error: read.error })} error={read.error} placeholder={Wait} onRetry={read.reload}
        empty={<p className="arrange-facts">There is no library of films.</p>}>
        {from && (
          <div className="arrange-rule">
            {libraries.length > 1 && (
              <ChoiceField label="Library" value={String(from.library)} choices={libraries.map(({ library, name }) => [String(library), name])} onSave={(library) => set({ library: Number(library), ratings: [] })} />
            )}
            <ChoiceField label="Films" value={picked.which} choices={FILM_CHOICES.map(({ key, name }) => [key, name])} onSave={(which) => set({ which })} />
            {from.ratings.length > 1 && (
              <fieldset className="arrange-ratings">
                <legend>Rated{picked.ratings.length === 0 && ' (any)'}</legend>
                {from.ratings.map((rating) => (
                  <label key={rating}>
                    <input type="checkbox" checked={picked.ratings.includes(rating)} onChange={({ target }) => set({ ratings: from.ratings.filter((each) => (each === rating ? target.checked : picked.ratings.includes(each))) })} />
                    <span>{rating}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <RuleCount visit={visit} settings={settings} line={filmsLine({ library: from.library, which: picked.which, ratings: picked.ratings })} onLine={onLine} />
          </div>
        )}
      </ReadSlot>
    </>
  );
}

const CountWait = () => <span className="arrange-facts"><SkeletonText width="9ch" /></span>;
function RuleCount({ visit, settings, line, onLine }) {
  const { tried, outcome, error, retry } = useTried(visit, [line]);
  const one = tried?.[0];
  const here = settings.lines.some((each) => sameLine(each.line, line));
  const words = !one ? null : here ? 'Already on this display' : one.count === null ? 'It could not be read just now' : one.count ? howMany(one.count) : 'No film is like that now';
  return (
    <div className="arrange-rule__end">
      <ReadSlot componentId="AddTitles.RuleCount" regionId="CountWait" name="how many films" outcome={outcome} error={error} placeholder={CountWait} onRetry={retry}><span role="status">{words}</span></ReadSlot>
      {one?.count === null && <Button variant="secondary" density="compact" onClick={retry}>Try again</Button>}
      <Button variant="primary" density="compact" disabled={!one?.count || here} onClick={() => onLine(one)}>Add</Button>
    </div>
  );
}

function Body({ visit, settings, onAdd }) {
  const search = useContentCombobox(SEARCH);
  const [step, setStep] = useState({ at: 'find' });
  const find = () => setStep({ at: 'find' });
  const onLine = (tried) => onAdd(addLine(settings, tried, lineWords(tried).name));
  const onTitle = (title) => onAdd(addTitle(settings, title));
  if (step.at === 'from') return <From visit={visit} settings={settings} item={step.item} onBack={find} onLine={onLine} onTitle={onTitle} />;
  if (step.at === 'rule') return <Rule visit={visit} settings={settings} onBack={find} onLine={onLine} />;
  return <Find visit={visit} settings={settings} search={search} onFrom={(item) => setStep({ at: 'from', item })} onTitle={onTitle} onRule={() => setStep({ at: 'rule' })} />;
}

/** @param {{visit: Object, settings: Object, run: (edit: Object) => void}} props */
export function AddTitles({ visit, settings, run }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PlainButton className="arrange-act arrange-add-titles" onClick={() => setOpen(true)}><IconPlus size={18} stroke={1.6} aria-hidden />Add titles from</PlainButton>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Add titles to ${settings.name}`}>
        <Body visit={visit} settings={settings} onAdd={(edit) => { setOpen(false); run(edit); }} />
      </Sheet>
    </>
  );
}

export default AddTitles;
