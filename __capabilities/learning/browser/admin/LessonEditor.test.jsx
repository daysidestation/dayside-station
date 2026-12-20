// @vitest-environment dayside-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { it, expect, afterEach, vi } from 'vitest';
import { LessonEditor, beatRegistry } from '../public.mjs';
afterEach(cleanup);
const click = (name) => fireEvent.click(screen.getByText(name));
const type = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function setup(initial) {
  let doc = initial;
  const client = {
    list: async () => (doc ? [doc] : []),
    read: async () => doc,
    history: async () => [],
    save: vi.fn(async (draft, revision) => {
      expect(revision).toBe(doc?.revision ?? 0);
      return (doc = { ...draft, revision: revision + 1 });
    }),
    preview: async () => ({
      draft: doc,
      errors:
        doc.beats[0]?.references?.[0] && !doc.beats[0].references[0].approval
          ? [{ message: 'Review the source match' }]
          : [],
      references: [
        {
          id: 'r',
          matches: [
            {
              id: 'wp:1',
              title: 'Flower',
              approval: 'ok',
              mode: 'snapshot',
              material: { text: 'Pages' },
            },
          ],
        },
      ],
    }),
    publish: vi.fn(async () => ({ ...doc, publisher: 'Reviewer' })),
    search: async () => [{ id: 'plex:123', title: 'Movie', src: '/stream/movie' }],
    upload: async () => '/upload.jpg',
  };
  const registry = {
    ...beatRegistry,
    'wide@1': {
      fields: ['caption'],
      validate: () => true,
      minWidth: 1200,
      Component: ({ inputs }) => <strong>{Object.keys(inputs).join()}</strong>,
    },
  };
  render(<LessonEditor client={client} registry={registry} delay={5} />);
  return client;
}
it('creates six beats, edits order, restores a deletion, validates and publishes only the reviewed autosave', async () => {
  const client = setup();
  fireEvent.click(await screen.findByText('New lesson'));
  type('Objective', 'Grow');
  click('Add beat');
  expect(screen.getByText(/Invalid module inputs/)).toBeTruthy();
  type('Text', 'Plant');
  for (let i = 1; i < 6; i++) {
    click('Add beat');
    type('Text', 'Page ' + i);
  }
  click('Move up');
  click('Delete beat');
  click('Undo delete');
  await screen.findByText(/Saved · revision/);
  click('Review lesson');
  fireEvent.click(await screen.findByLabelText(/I reviewed/));
  click('Publish');
  await waitFor(() => expect(client.publish).toHaveBeenCalled());
  expect(client.save.mock.calls.at(-1)[0].beats.map((b) => b.with.text)).toEqual([
    'Plant',
    'Page 1',
    'Page 2',
    'Page 3',
    'Page 5',
    'Page 4',
  ]);
});
it('opens workbook metadata, discovers modules, excludes private inputs and approves the canonical result', async () => {
  const client = setup({
    id: 'school',
    revision: 4,
    objective: 'Explore',
    source: { course: 'a' },
    beats: [
      {
        id: 'b',
        use: 'wide@1',
        with: { caption: 'Hi', privateKey: 'secret' },
        references: [{ id: 'r', code: 'WP', query: 'flower' }],
      },
    ],
  });
  fireEvent.click(await screen.findByText('Explore'));
  await screen.findByText('wide@1');
  type('Caption', 'Demo');
  click('Tablet');
  expect(screen.getByText(/too narrow/i)).toBeTruthy();
  click('TV');
  expect(screen.getByText('caption')).toBeTruthy();
  await screen.findByText(/Saved · revision/);
  click('Review lesson');
  fireEvent.click(await screen.findByText('Approve Flower'));
  await waitFor(() =>
    expect(client.save.mock.calls.at(-1)[0]).toMatchObject({
      source: { course: 'a' },
      beats: [{ references: [{ approval: 'ok' }] }],
    }),
  );
});
it('selects catalog media and uploads artwork', async () => {
  setup();
  fireEvent.click(await screen.findByText('New lesson'));
  click('Add beat');
  type('Module', 'video@1');
  type('Catalog search', 'film');
  click('Search');
  fireEvent.click(await screen.findByText('Movie'));
  expect(screen.getByLabelText('Media path').value).toBe('/stream/movie');
  type('Module', 'image@1');
  fireEvent.change(screen.getByLabelText('Upload image'), {
    target: { files: [new File(['a'], 'a.jpg')] },
  });
  await waitFor(() => expect(screen.getByLabelText('Media path').value).toBe('/upload.jpg'));
});

it('serializes edits through an in-flight save and reopens the acknowledged draft', async () => {
  const client = setup();
  fireEvent.click(await screen.findByText('New lesson'));
  let release;
  client.save.mockImplementationOnce(
    (doc, rev) =>
      new Promise((resolve) => {
        release = () => resolve({ ...doc, revision: rev + 1 });
      }),
  );
  type('Objective', 'First');
  await waitFor(() => expect(release).toBeTruthy());
  type('Objective', 'Second');
  const second = { id: 'book', revision: 2, objective: 'Second', beats: [] };
  client.save.mockResolvedValueOnce(second);
  release();
  await screen.findByText('Saved · revision 2');
  expect(client.save.mock.calls[1][0].objective).toBe('Second');
  expect(client.save.mock.calls[1][1]).toBe(1);
  client.list = async () => [second];
  client.read = async () => second;
  click('‹ Lessons');
  fireEvent.click(await screen.findByText('Second'));
  expect((await screen.findByLabelText('Objective')).value).toBe('Second');
});
it('restores a publication as a fresh draft and requires another live source review', async () => {
  const initial = { id: 'book', revision: 4, objective: 'Today', beats: [] };
  const client = setup(initial);
  client.history = async () => [{ revision: 1, objective: 'Yesterday', publisher: 'reviewer' }];
  client.published = async () => ({
    ...initial,
    revision: 1,
    publisher: 'reviewer',
    objective: 'Yesterday',
    beats: [
      {
        id: 'beat',
        use: 'paper@1',
        with: {},
        references: [
          { id: 'r', query: '123', code: 'PX', sourceId: 'plex:123', mode: 'live', optional: true },
        ],
      },
    ],
  });
  fireEvent.click(await screen.findByText('Today'));
  fireEvent.click(await screen.findByText('Restore revision 1 as draft'));
  await screen.findByText('Saved · revision 5');
  const [draft, version] = client.save.mock.calls[0];
  expect(version).toBe(4);
  expect(draft.publisher).toBeUndefined();
  expect(draft.beats[0].references).toEqual([
    { id: 'r', query: '123', code: 'PX', optional: true },
  ]);
});

const quiz = {
  id: 'quiz',
  revision: 1,
  objective: 'Quiz',
  beats: [{ id: 'q', use: 'choice@1', with: { options: ['Cat', 'Dog'] }, answerKey: 1 }],
};
it('clears the key on option changes and prevents reviewing empty lines', async () => {
  const client = setup(quiz);
  fireEvent.click(await screen.findByText('Quiz'));
  await screen.findByLabelText('Module');
  type(/Choices · one per line/, 'Dog\nCat\n');
  await screen.findByText('Saved · revision 2');
  expect(client.save.mock.calls[0][0].beats[0].answerKey).toBeUndefined();
  expect(screen.getByText('Review lesson').disabled).toBe(true);
  expect(screen.getByText(/blank choices/i)).toBeTruthy();
});
it('requires fresh confirmation even for another review of the same revision', async () => {
  setup(quiz);
  fireEvent.click(await screen.findByText('Quiz'));
  fireEvent.click(await screen.findByText('Review lesson'));
  fireEvent.click(await screen.findByLabelText(/I reviewed/));
  click('Review lesson');
  await waitFor(() => expect(screen.getByText('Publish').disabled).toBe(true));
});
it('lets a publisher repair missing modules and malformed choice inputs', async () => {
  setup({
    ...quiz,
    beats: [{ id: 'one' }, { id: 'two', use: 'choice@1', with: { options: 'invalid' } }],
  });
  fireEvent.click(await screen.findByText('Quiz'));
  await screen.findByText(/Unknown module/);
  type('Module', 'paper@1');
  click(/2 · choice/);
  type(/Choices · one per line/, 'One\nTwo');
  await screen.findByText(/Saved · revision/);
  expect(screen.getByText('Review lesson').disabled).toBe(false);
});
it.each([
  [[null]],
  [{}],
  [[{ id: 'one', use: 'choice@1', with: { options: [{}] }, references: [null] }]],
])('keeps malformed drafts open for correction %#', async (beats) => {
  setup({ ...quiz, beats });
  fireEvent.click(await screen.findByText('Quiz'));
  expect(await screen.findByText('Add beat')).toBeTruthy();
  expect(screen.getByText('Review lesson').disabled).toBe(true);
});

it('prepares a saved slide, finds an allowed verse and submits without publisher controls',async()=>{
 const doc={id:'topic',revision:1,objective:'Teach',assignment:{prompt:'Make a slide'},beats:[{id:'x',use:'text@1',with:{text:'Start'}}]};
 const client={student:true,list:async()=>[doc],history:async()=>[],read:async()=>doc,
 save:vi.fn(async(draft,revision)=>({...draft,revision:revision+1})),
 sources:async()=>[{title:'John 3:16',code:'SC',query:'John 3',sourceId:'verse',text:'Loved'}],
 submit:vi.fn(async()=>({...doc,status:'waiting',revision:4}))};
 render(<LessonEditor client={client} delay={5}/>);
 fireEvent.click(await screen.findByText('Teach'));
 expect(await screen.findByText(/Make a slide/)).toBeTruthy();
 expect(screen.queryByText('Review lesson')).toBeNull();
 expect(screen.queryByText('Publication history')).toBeNull();
 type('Text','Grow');
 await screen.findByText(/Saved · revision 2/);
 click('Find sources');
 fireEvent.click(await screen.findByText('Use this verse'));
 await screen.findByText(/Saved · revision 3/);
 click('Submit for review');
 await screen.findByText(/waiting/);
 expect(client.submit).toHaveBeenCalledWith('topic',3);
});
