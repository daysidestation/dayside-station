import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import * as sass from 'sass';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(path, import.meta.url).href);
const mantine = readFileSync(createRequire(at('../../../../frontend/package.json')).resolve('@mantine/core/styles.css'), 'utf8');
const lists = sass.compile(at('./ContentLists.scss')).css;
const admin = sass.compile(at('../../../../frontend/src/modules/Admin/Admin.variables.scss')).css;

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, 60_000);
afterAll(async () => { await browser?.close(); });

// A stylesheet stays loaded after its app closes, so Admin's rules meet every other app's lists in the same tab.
it('keeps the look of Admin\'s dropdowns to Admin', async () => {
  const page = await browser.newPage();
  try {
    const dropdown = (id) => `<div id="${id}" class="mantine-Popover-dropdown mantine-Combobox-dropdown m_38a85659 m_88b62a41">Rows</div>`;
    await page.setContent(`<html data-mantine-color-scheme="dark"><style>${mantine}${admin}${lists}</style><body>
      <div class="admin-theme" style="--ds-surface-alt:rgb(1, 2, 3);--ds-accent:rgb(4, 5, 6)">${dropdown('admin')}</div>
      <div style="--ds-accent:rgb(4, 5, 6)">${dropdown('other')}</div></body></html>`);
    const look = (id) => page.evaluate((el) => {
      const { backgroundColor, borderTopWidth, minWidth } = getComputedStyle(document.getElementById(el));
      return { backgroundColor, borderTopWidth, minWidth };
    }, id);
    expect(await look('admin')).toEqual({ backgroundColor: 'rgb(1, 2, 3)', borderTopWidth: '2px', minWidth: '350px' });
    const other = await look('other');
    expect(other.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(other).toMatchObject({ borderTopWidth: '1px', minWidth: expect.not.stringMatching('350px') });
  } finally { await page.close(); }
}, 60_000);
