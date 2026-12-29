import { expect, it, vi } from 'vitest';
import { publicWebPage } from './PublicWebPage.mjs';

const answer = (body, type = 'text/html; charset=utf-8', ok = true) => ({ ok, headers: { 'content-type': type }, data: Buffer.from(body) });

it('answers the page as it was sent, in its own character set', async () => {
  const fetchPage = vi.fn(async () => answer('<p>Zoë</p>'));
  expect(await publicWebPage({ fetchPage })('https://example.org/a')).toEqual({ html: '<p>Zoë</p>' });
  expect(fetchPage).toHaveBeenCalledWith('https://example.org/a', expect.objectContaining({ maxBytes: 5 * 1024 * 1024 }));
  const latin = { ok: true, headers: { 'content-type': 'text/html' }, data: Buffer.from('<meta charset="iso-8859-1"><p>Zo\xEB</p>', 'latin1') };
  expect((await publicWebPage({ fetchPage: async () => latin })('https://example.org/a')).html).toContain('Zoë');
});

it.each([
  ['a file', async () => answer('%PDF', 'application/pdf')],
  ['an error page', async () => answer('gone', undefined, false)],
  ['an address it may not open', async () => { throw new Error('blocked'); }],
])('says so for %s, without the reason a private address was refused', async (_name, fetchPage) => {
  await expect(publicWebPage({ fetchPage })('https://example.org/a')).rejects.toMatchObject({ code: 'page_unreadable', message: 'That page could not be opened' });
});

it('refuses an address inside the household by itself', async () => {
  await expect(publicWebPage()('http://127.0.0.1/a')).rejects.toMatchObject({ code: 'page_unreadable' });
});
