import {datedLessons} from '../../../../../frontend/src/composition/LessonPlanner.jsx';
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OverTimeSection, { peopleTemplate } from './OverTimeSection.jsx';
import PlayersSection from './PlayersSection.jsx';
import {
  cellAt, clickCounter, renderPlanner, stubCatalog, waitForTable,
} from './journeys/harness.jsx';
import { createFakeServer } from './journeys/fakeServer.js';
import { eveningSeries } from './journeys/fixtures.js';
import { ListsContext } from '../../../../../__capabilities/content-catalog/browser/admin/ListsContext.js';
import { createParameterEditorRegistry } from '../../../../../frontend/src/composition/participants/ParameterEditor.js';

vi.mock('../../../../../__capabilities/content-catalog/browser/admin/CapabilityWarning.jsx', () => ({
  CapabilityWarning: () => null,
}));

const RULE_WORDS = /\b(repeat|rotate|next|pick)\b/;
const listsContext = { sections: [], flatItems: [], contentInfoMap: new Map(), setContentInfo: () => {} };

function renderSection(row, props = {}) {
  const onChange = vi.fn();
  const checkRule = props.checkRule || vi.fn(async () => ({ document: { ok: true } }));
  render(
    <MantineProvider env="test">
      <MemoryRouter>
        <ListsContext.Provider value={listsContext}>
          <OverTimeSection row={row} onChange={onChange} checkRule={checkRule} />
        </ListsContext.Provider>
      </MemoryRouter>
    </MantineProvider>,
  );
  return { onChange, checkRule };
}

async function pickIn(name, value, shown = /Choose|Add one/) {
  const picker = screen.getByLabelText(name);
  fireEvent.click(within(picker).getByText(shown));
  const input = await within(picker).findByLabelText('Search content...');
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
}

beforeEach(() => {
  stubCatalog();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const appRow = { title: 'Featured', item: { input: 'app:bank/person-1', action: 'Open' }, rule: { kind: 'repeat' } };

describe('OverTimeSection', () => {
  it('"Same every week" and "Choose each week" set the row at once', () => {
    const { onChange } = renderSection({ ...appRow, rule: { kind: 'pick', when_empty: 'hold' } });
    fireEvent.click(screen.getByText('Same every week'));
    expect(onChange).toHaveBeenLastCalledWith({ rule: { kind: 'repeat' } });
    fireEvent.click(screen.getByText('Choose each week'));
    expect(onChange).toHaveBeenLastCalledWith({ rule: { kind: 'pick', when_empty: 'hold' } });
    fireEvent.click(screen.getByLabelText('Leave it off'));
    expect(onChange).toHaveBeenLastCalledWith({ rule: { kind: 'pick', when_empty: 'off' } });
  });

  it('"Take turns" goes through everyone, or through a list built with the picker', async () => {
    const { onChange } = renderSection(appRow);
    fireEvent.click(screen.getByText('Take turns'));
    fireEvent.click(screen.getByLabelText('Everyone in turn'));
    const everyone = { kind: 'rotate', over: 'people', value: 'app:bank/{person.id}' };
    expect(onChange).toHaveBeenLastCalledWith({ rule: everyone });
    fireEvent.click(screen.getByLabelText('These, in turn'));
    await pickIn('Add a turn', 'src:item/1');
    const these = { kind: 'rotate', values: ['src:item/1'] };
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ rule: these }));
  });

  it('only a row that opens an app can go through everyone', () => {
    expect(peopleTemplate({ item: { input: 'src:item/1' } })).toBeNull();
    renderSection({ ...appRow, item: { input: 'src:item/1', action: 'Play' } });
    fireEvent.click(screen.getByText('Take turns'));
    expect(screen.getByLabelText('Everyone in turn')).toBeDisabled();
  });

  it('a row chosen week by week can go through everyone when it shows an app', () => {
    const chosenWeekly = { title: 'Turn row', item: { action: 'Open' }, rule: { kind: 'pick', when_empty: 'hold' } };
    expect(peopleTemplate(chosenWeekly)).toBeNull();
    expect(peopleTemplate(chosenWeekly, 'app:app-x/parent-1')).toBe('app:app-x/{person.id}');
    expect(peopleTemplate(chosenWeekly, 'src:item/1')).toBeNull();
  });

  it('"In order from…" checks the source and says so when it cannot be played in order', async () => {
    const refusal = Object.assign(new Error('nope'), { status: 422 });
    const checkRule = vi.fn(async (within) => {
      if (within === 'src:item/7') {
        throw refusal;
      }
      return { document: { ok: true } };
    });
    const { onChange } = renderSection(appRow, { checkRule });
    fireEvent.click(screen.getByText('In order from…'));
    await pickIn('Play in order from', 'src:item/7');
    expect(await screen.findByRole('alert')).toHaveTextContent('This can\'t be played in order.');
    expect(onChange).not.toHaveBeenCalled();
    await pickIn('Play in order from', 'src:item/1', 'Item Seven');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ rule: { kind: 'next', within: 'src:item/1' } }));
  });

  it('never shows the rule names', () => {
    renderSection(appRow);
    for (const choice of ['Take turns', 'In order from…', 'Choose each week', 'Same every week']) {
      fireEvent.click(screen.getByText(choice));
      expect(document.body.textContent).not.toMatch(RULE_WORDS);
    }
  });
});

describe('PlayersSection', () => {
  const Panel = ({ participants }) => {
    const names = participants.map((person) => person.display.name).join(', ');
    return <div>Panel for {names}</div>;
  };
  const editor = {
    consumer: { id: 'games', version: 1 },
    Panel,
    defaultSettings: () => ({}),
    remapParticipantKeys: ({ settings }) => settings,
  };
  const people = [
    { id: 'p1', display: { name: 'Person One', avatar: { kind: 'user-avatar', userId: 'person-1' } } },
    { id: 'p2', display: { name: 'Person Two', avatar: null } },
  ];

  it('chooses players by portrait and name, and passes them to the activity editor', () => {
    const onChange = vi.fn();
    const setup = { participants: { mode: 'explicit', ids: ['p1'] }, settings: {}, consumer: editor.consumer };
    render(
      <MantineProvider env="test">
        <PlayersSection setup={setup} people={people} editor={editor} onChange={onChange} name="row" />
      </MantineProvider>,
    );
    expect(screen.getByText('Panel for Person One')).toBeTruthy();
    expect(document.querySelector('img[src*="person-1"]')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Person Two'));
    expect(onChange.mock.calls[0][0].participants).toEqual({ mode: 'explicit', ids: ['p1', 'p2'] });
  });
});

describe('adding a person', () => {
  const editor = {
    consumer: { id: 'games', version: 1 },
    Panel: ({ participants }) => <div>Panel for {participants.map((person) => person.display.name).join(', ')}</div>,
    defaultSettings: () => ({}),
    remapParticipantKeys: ({ settings }) => settings,
  };
  const people = [{ id: 'p1', display: { name: 'Person One', avatar: null } }];
  const candidates = [
    { person: { kind: 'guest', id: 'visitor-1' }, display: { name: 'Grandma Rose', avatar: null } },
    { person: { kind: 'user', id: 'person-9' }, display: { name: 'Cousin Ada', avatar: null } },
  ];

  it('"Add person…" finds someone by name and adds them, with no chips', async () => {
    const onAddPerson = vi.fn();
    const setup = { participants: { mode: 'explicit', ids: ['p1'] }, settings: {}, consumer: editor.consumer };
    render(
      <MantineProvider env="test">
        <PlayersSection
          setup={setup}
          people={people}
          candidates={candidates}
          editor={editor}
          onChange={vi.fn()}
          onAddPerson={onAddPerson}
          name="row"
        />
      </MantineProvider>,
    );
    const search = screen.getByPlaceholderText('Add person…');
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: 'gran' } });
    expect(screen.queryByText('Cousin Ada')).toBeNull();
    fireEvent.click(await screen.findByText('Grandma Rose'));
    expect(onAddPerson).toHaveBeenCalledWith(candidates[0]);
    expect(document.querySelector('.mantine-Pill-root, .mantine-Chip-root')).toBeNull();
  });
});

describe('the planner\'s parameters modal', () => {
  it('has "Over time" for every row, and "Players" only where an activity editor matches', async () => {
    const fixture = eveningSeries();
    const server = createFakeServer(fixture);
    const consumer = { id: 'games', version: 1 };
    server.describe = async (target) => {
      const isGame = target.value === 'gratitude';
      return { document: isGame ? { consumer, editorKey: 'games', selectorSupport: ['all', 'explicit'] } : null };
    };
    const editors = createParameterEditorRegistry([{ itemType: consumer, Panel: () => <div>Game settings</div>, defaultSettings: () => ({}), remapParticipantKeys: ({ settings }) => settings, parametersOf: () => ({ item: {}, perParticipant: {} }) }]);
    renderPlanner({ server, editors });
    await waitForTable();
    const clicks = clickCounter();
    const gameRow = cellAt('2026-01-04', 'Game').closest('.item-row');
    await waitFor(() => expect(within(gameRow).getByRole('button', { name: /Parameters for Game/ })).toBeTruthy());
    await clicks.click(within(gameRow).getByRole('button', { name: /Parameters for Game/ }));
    expect(await screen.findByRole('region', { name: 'Over time' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Players' })).toBeTruthy();
    expect(screen.getByText('Game settings')).toBeTruthy();
    const reviewRow = cellAt('2026-01-04', 'Review').closest('.item-row');
    // The open modal hides the table from the accessibility tree.
    const reviewGear = within(reviewRow).getByRole('button', { name: /Parameters for Review/, hidden: true });
    expect(reviewGear.getAttribute('aria-label')).toBe('Parameters for Review: Over time');
  });

  it('flags a stored setting the activity no longer offers, and one for someone not on the list', async () => {
    const fixture = eveningSeries();
    const consumer = { id: 'games', version: 1 };
    fixture.program.rows.game.setup = {
      schema: 'agenda-activity-setup/v1', action: 'open', participants: { mode: 'plan' }, consumer,
      settings: { item: {}, people: { p1: { mode: 'whisper' }, gone: { mode: 'loud' } } },
    };
    const directory = [
      { person: { kind: 'user', id: 'person-1' }, display: { name: 'Person One', avatar: null } },
      { person: { kind: 'user', id: 'person-2' }, display: { name: 'Person Two', avatar: null } },
    ];
    const server = createFakeServer({ ...fixture, people: directory });
    server.describe = async (target) => {
      const isGame = target.value === 'gratitude';
      const parameterSchema = { perParticipant: { mode: { type: 'enum', values: ['plain', 'loud'] } } };
      return { document: isGame ? { consumer, selectorSupport: ['all', 'explicit'], parameterSchema } : null };
    };
    const editors = createParameterEditorRegistry([{
      itemType: consumer, Panel: () => <div>Game settings</div>, defaultSettings: () => ({}),
      remapParticipantKeys: ({ settings }) => settings,
      parametersOf: (settings) => ({ item: settings.item, perParticipant: settings.people }),
    }]);
    renderPlanner({ server, editors });
    await waitForTable();
    const gameRow = cellAt('2026-01-04', 'Game').closest('.item-row');
    await waitFor(() => expect(within(gameRow).getByLabelText(/Game has settings to check/)).toBeTruthy());
    fireEvent.click(within(gameRow).getByRole('button', { name: /Parameters for Game/ }));
    const flags = await screen.findByRole('status', { name: 'Settings to check' });
    expect(within(flags).getByText('Mode for Person One: "whisper" is no longer offered, so they get the usual setting.')).toBeTruthy();
    expect(within(flags).getByText('Someone no longer on the list has a saved setting, so it is not used.')).toBeTruthy();
  });

  it('"Add person…" brings a guest for tonight, and they play', async () => {
    const fixture = eveningSeries();
    const directory = [
      { person: { kind: 'user', id: 'person-1' }, display: { name: 'Person One', avatar: null } },
      { person: { kind: 'user', id: 'person-2' }, display: { name: 'Person Two', avatar: null } },
      { person: { kind: 'guest', id: 'visitor-1' }, display: { name: 'Grandma Rose', avatar: null } },
    ];
    const server = createFakeServer({ ...fixture, people: directory });
    const consumer = { id: 'games', version: 1 };
    server.describe = async (target) => {
      const isGame = target.value === 'gratitude';
      return { document: isGame ? { consumer, editorKey: 'games', selectorSupport: ['all', 'explicit'] } : null };
    };
    const Panel = ({ participants }) => <div>Playing: {participants.map((p) => p.display.name).join(', ')}</div>;
    const editors = createParameterEditorRegistry([
      { itemType: consumer, Panel, defaultSettings: () => ({}), remapParticipantKeys: ({ settings }) => settings, parametersOf: () => ({ item: {}, perParticipant: {} }) },
    ]);
    renderPlanner({ server, editors });
    await waitForTable();
    const gameRow = cellAt('2026-01-04', 'Game').closest('.item-row');
    await waitFor(() => expect(within(gameRow).getByRole('button', { name: /Parameters for Game/ })).toBeTruthy());
    fireEvent.click(within(gameRow).getByRole('button', { name: /Parameters for Game/ }));
    const search = await screen.findByPlaceholderText('Add person…');
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: 'Grand' } });
    fireEvent.click(await screen.findByText('Grandma Rose'));
    await waitFor(() => {
      const sent = server.requests.filter(([kind]) => kind === 'commands').flatMap(([, commands]) => commands);
      const guest = { type: 'add-person', person: { kind: 'guest', id: 'visitor-1' }, date: '2026-01-04' };
      // Everyone plays here, so the guest needs adding only to tonight's people.
      expect(sent).toEqual([expect.objectContaining(guest)]);
    });
    await waitFor(() => expect(screen.getByText('Playing: Person One, Person Two, Grandma Rose')).toBeTruthy());
    expect(await screen.findByText(/Added Grandma Rose tonight/)).toBeTruthy();
  });

  it('marks a row that fills itself in the Config column', async () => {
    renderPlanner({ fixture: eveningSeries() });
    await waitForTable();
    const featured = cellAt('2026-01-04', 'Featured').closest('.item-row');
    expect(within(featured).getByLabelText(/Takes turns by itself/)).toBeTruthy();
  });
});

it('changes the presenter and helper for only the planned meeting', async () => {
  const fixture=eveningSeries();
  fixture.program.rows.game.item.input='app:lesson/plants/person-1/person-2';
  const people=fixture.program.people.map(({person})=>({person,display:{name:person.id,avatar:null}}));
  const server=createFakeServer({...fixture,people});
  renderPlanner({server,editors:{dated:datedLessons}});
  await waitForTable();
  const row=cellAt('2026-01-04','Game').closest('.item-row');
  fireEvent.click(within(row).getByRole('button',{name:/Parameters for Game/}));
  const presenter=await screen.findByLabelText(/Presenter for 2026-01-04/);
  fireEvent.change(presenter,{target:{value:'person-2'}});
  const helpers=screen.getByLabelText('Helpers');
  fireEvent.change(helpers,{target:{value:'person-1'}});
  fireEvent.click(screen.getByText('Assign for this meeting only'));
  await waitFor(()=>expect(server.requests.filter(([kind])=>kind==='commands').flatMap(([,commands])=>commands))
    .toMatchObject([{type:'set-cell',date:'2026-01-04',row:'game',value:{input:'app:lesson/plants/person-2/person-1',once:true,carry:false}}]));
});

it('adds a certified revision from the editor to one meeting with the chosen position and attendees',async()=>{
 const table={columns:[{date:'2026-01-04',rows:[]}],program:{sections:[{uid:'main',rows:[]}],
 people:['a','b'].map(id=>({id,person:{kind:'user',id}}))}};
 const people=['a','b','outside'].map(id=>({person:{kind:'user',id},display:{name:id}}));
 const schedule=vi.fn();
 vi.spyOn(globalThis,'fetch').mockResolvedValue({ok:true,json:async()=>[
   {id:'garden',certified:[{revision:5,objective:'Seeds',student:'a'}]},
   {id:'unreviewed'}]});
 render(<datedLessons.Picker table={table} people={people} dateChanges={{schedule}}
   params={new URLSearchParams('lesson=garden&revision=5')}/>);
 await screen.findByText(/Seeds · a · revision 5/);
 const choose=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
 choose(/Meeting/,'2026-01-04');
 expect(screen.queryByText('outside')).toBeNull();
 choose(/Presenter/,'a');
 choose(/Helper/,'b');
 choose(/Position/,'main:start');
 fireEvent.click(screen.getByText('Add to this meeting only'));
 expect(schedule).toHaveBeenCalledWith('2026-01-04',expect.objectContaining({
   target:'app:lesson/garden.r5/a/b',action:'Open',placement:{section:'main',after:'start'}
 }),undefined);
});
