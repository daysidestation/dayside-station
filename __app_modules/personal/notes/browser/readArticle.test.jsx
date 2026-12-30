import { expect, it } from 'vitest';
import { readArticle, readBookmark } from './readArticle.js';

const para = n => `<p>Honey bees keep a colony of many thousand workers, and every one of them has a task that changes with her age. Part ${n} says what the <a href="/wiki/Forager">foragers</a> do on a warm day when the lime trees are in flower.</p>`;
const page = (body, head = '') => `<!doctype html><html><head><title>Bees | Example</title>${head}</head><body><nav><a href="/">Home</a><a href="/shop">Shop</a></nav>
  <article><h1>Bees</h1>${body}</article><aside class="ad">Buy a hive today</aside><footer>Cookies</footer></body></html>`;

it('keeps the article and leaves the rest of the page behind', () => {
  const found = readArticle(page([1, 2, 3, 4].map(para).join('') + '<h2>Swarms</h2><ul><li>In May</li><li>In June</li></ul><table><thead><tr><th>Bee</th><th>Days</th></tr></thead><tbody><tr><td>Worker</td><td>42</td></tr></tbody></table><img src="/hive.jpg" alt="A hive">',
    '<meta name="author" content="By Jane Doe"><meta property="article:published_time" content="2026-03-03T12:00:00Z">'), 'https://example.org/wiki/Bee');
  expect(found).toMatchObject({ author: 'Jane Doe', minutes: 1 });
  expect(found.title).toMatch(/^Bees/);
  expect(found.published).toContain('2026');
  expect(found.body).toContain('[foragers](https://example.org/wiki/Forager)');
  expect(found.body).toContain('## Swarms');
  expect(found.body).toMatch(/- +In May/);
  expect(found.body).toMatch(/\| Worker +\| 42 +\|/);
  expect(found.body).toContain('![A hive](https://example.org/hive.jpg)');
  expect(found.body).not.toMatch(/Shop|Buy a hive|Cookies/);
});

it('writes every table as a plain grid, whatever is merged or nested in it', () => {
  const table = `<table style="border:1px"><caption>Castes</caption><tr><th colspan="2">Honey bee</th></tr><tr><td rowspan="2"><p>Female</p></td><td><ul><li>Queen</li><li>Worker</li></ul></td></tr><tr><td><table><tr><td>42</td><td>days</td></tr></table></td></tr></table>
    <table><tr><td><p>Only a frame round these words.</p></td></tr></table>`;
  const { body } = readArticle(page([1, 2, 3, 4].map(para).join('') + table + '<p>See <a href="#castes">above</a>.</p>'), 'https://example.org/a');
  expect(body).not.toMatch(/<\/?(table|div|td|p)/);
  expect(body).toContain('Castes');
  expect(body.replace(/ +/g, ' ')).toMatch(/\nHoney bee\n\n\| +\| +\|\n\| --- \| --- \|\n\| Female \| Queen Worker \|\n\| \| 42 days \|/);
  expect(body).toMatch(/^Only a frame round these words\.$/m);
  expect(body).toContain('See above.');
});

it('carries nothing that could run, or act on the station', () => {
  const bad = `<script>window.ran = 1</script><p onclick="x()">Press <a href="javascript:alert(1)">here</a> or <a href="${location.origin}/api/v1/off">there</a>.</p><img src="${location.origin}/api/v1/off" alt="x"><img src="data:image/png;base64,AA" alt="y"><iframe src="https://evil.example/"></iframe><a href="/edit"><img src="/pencil.png" width="20" alt="Edit"></a>`;
  const { body } = readArticle(page([1, 2, 3, 4].map(para).join('') + bad), 'https://example.org/a');
  expect(body).toContain('Press here or there.');
  expect(body).not.toMatch(/javascript:|<script|onclick|<iframe|\/api\/v1|data:|pencil|\/edit/);
  expect(window.ran).toBeUndefined();
});

it('says there is none on a page with no article', () => {
  expect(readArticle('<html><body><nav><a href="/a">A</a></nav><form><input></form></body></html>', 'https://example.org/')).toBeNull();
  expect(readArticle('', 'https://example.org/')).toBeNull();
});

it('keeps a link around a whole box on one line, with its picture before it', () => {
  const box = '<a href="/hive"><div><img src="/hive.jpg" alt="A hive"></div><div><h3>Oak hive</h3><p>Ten frames</p></div></a><a href="/smoker"><div><img src="/smoker.jpg" alt=""></div></a>';
  const { body, listing } = readArticle(page([1, 2, 3, 4].map(para).join('') + box), 'https://example.org/wiki/Bee');
  expect(body).toContain('![A hive](https://example.org/hive.jpg)\n\n[Oak hive Ten frames](https://example.org/hive)');
  expect(body).toContain('![](https://example.org/smoker.jpg)');
  expect(body).not.toMatch(/(^|[^\]])\[\s*(\n|$)|^\]\(/m);
  expect(listing).toBe(false);
});

it('tells a shelf of things and a page of links from something to read', () => {
  const shelf = Array.from({ length: 30 }, (_, n) => `<div><a href="/i/${n}"><div><img src="/${n}.jpg"></div></a><h2><a href="/i/${n}">Bike sensor ${n}</a></h2><div>4.5 out of 5 stars</div><div>$${n}.99</div><div>Delivery on Friday, in stock</div></div>`).join('');
  expect(readArticle(page(shelf), 'https://shop.example/s')?.listing ?? true).toBe(true);
  const front = Array.from({ length: 30 }, (_, n) => `<p><a href="/n/${n}">A long headline about something that happened today in the town of number ${n}, and what came of it later</a></p>`).join('');
  expect(readArticle(page(front), 'https://news.example/')?.listing ?? true).toBe(true);
});

it('reads what a page says of itself', () => {
  expect(readBookmark(page('', '<meta property="og:title" content="All about bees"><meta name="description" content="A short guide."><meta property="og:image" content="/cover.jpg">'), 'https://example.org/wiki/Bee'))
    .toEqual({ title: 'All about bees', text: 'A short guide.', image: 'https://example.org/cover.jpg' });
  expect(readBookmark('<p>Hi</p>', 'https://example.org/')).toEqual({ title: '', text: '', image: '' });
  expect(readBookmark('<meta property="og:image" content="javascript:alert(1)">', 'https://example.org/').image).toBe('');
});

it('ends with the last thing to read, not with a heading over links that stayed behind', () => {
  const { body } = readArticle(page([1, 2, 3, 4].map(para).join('') + '<h2>Swarming</h2><p>They leave in May, all at once.</p><h2>Related</h2><h3>More on bees</h3>'), 'https://example.org/a');
  expect(body).toMatch(/## Swarming\n\nThey leave in May, all at once\.$/);
});
