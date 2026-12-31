// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { layOut } from './layOut.js';

const source = 'https://example.org/a';

it('uses the page only when it says the words that were selected', async () => {
  const html = '<ul><li>Two eggs</li><li>A <b>lemon</b></li></ul>';
  expect(await layOut('Two eggs\nA lemon', { html, source })).toEqual({ body: '-   Two eggs\n-   A **lemon**', how: 'page', sure: true });
  expect(await layOut('Two eggs', { html, source })).toMatchObject({ how: 'rules' });
  expect(await layOut('Two eggs\nA lemon', { html: '<div>Two eggs</div><div>A lemon</div>', source })).toMatchObject({ how: 'rules', sure: false });
});

it('keeps a heading that the selection ends with', async () => {
  expect((await layOut('Whisk\nBake', { html: '<p>Whisk</p><h2>Bake</h2>', source })).body).toBe('Whisk\n\n## Bake');
});

it('reads a chat as one, ahead of its page', async () => {
  const text = 'Message from Ann, Hello there, Monday, 7:25 PM.\nHello there\nMessage from Bo, Good to see you, Monday, 7:26 PM.\nGood to see you';
  const chat = await layOut(text, { html: `<p>${text}</p>`, source });
  expect(chat).toMatchObject({ how: 'chat', sure: true });
  expect(chat.body).toContain('**Ann** (Monday, 7:25 PM): Hello there');
});

it('is quick with a long text of short lines', async () => {
  const from = performance.now();
  await layOut(Array.from({ length: 8000 }, (_, at) => `ab ${at % 7}`).join('\n'));
  expect(performance.now() - from).toBeLessThan(1000);
});
