import { applyMapping, joinSites, matchSite, parseMapping, parsed, readTab, savedSites, saveSites, siteAccess, splitSites } from './site-mapping.js';
import { templates } from './site-templates.js';

const el = (tag, props = {}, ...children) => {
  const { data, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, data);
  node.append(...children);
  return node;
};
/** Chrome's own opinion. Nothing is run or loaded by asking. */
const isSelector = selector => { try { document.createDocumentFragment().querySelector(selector); return true; } catch { return false; } };
const read = text => parseMapping(text, isSelector);
const siteOf = text => parsed(text)?.site ?? /^\s*site:\s*(.+)$/m.exec(text)?.[1] ?? 'A mapping that cannot be read';
const readsPage = mapping => Object.keys(mapping.read).length > 0;

const NAMES = { play: 'Plays', title: 'Title', cover: 'Cover', length: 'Length', author: 'Author' };
const written = ({ selector, attribute }) => selector + (attribute ? ` @${attribute}` : '');
const source = template => { const name = template.split(':')[0]; return name === 'url' ? 'the web' : name[0].toUpperCase() + name.slice(1); };

/** Enough to write one without leaving the page. The whole guide is __docs/guides/teach-dispatch-a-site.md. */
const GUIDE = [
  ['site', 'The address it is for. {id} catches one part of it; * stands for anything.'],
  ['read', 'Values from the page: a CSS selector, then @ and an attribute, or the selector alone for its text.'],
  ['play', 'What to play, such as immich:{id}, or url: and a web address.'],
  ['title, cover, length, author', 'Yours to add. Your station looks for any you leave out.'],
];
const guide = () => el('details', {}, el('summary', { textContent: 'How to write one' }),
  el('dl', {}, ...GUIDE.flatMap(([name, text]) => [el('dt', { textContent: name }), el('dd', { textContent: text })])),
  el('p', { textContent: 'Under any of them, a list with a dash before each choice is tried from the top.' }));

/** The settings section where a person teaches Dispatch their own sites. */
export async function siteSettings(root, browser) {
  const list = el('div'), form = el('form', { noValidate: true }), editor = el('div', { className: 'editor', hidden: true });
  const status = el('p', { role: 'status' });
  const exportButton = el('button', { type: 'button', className: 'plain', textContent: 'Export' });
  const importButton = el('button', { type: 'button', className: 'plain', textContent: 'Import' });
  const file = el('input', { type: 'file', accept: '.txt,.yaml,.yml,text/plain', hidden: true });
  const files = el('div', { className: 'line' }, importButton, exportButton);
  root.append(el('h2', { textContent: 'Your sites' }),
    el('p', { textContent: 'Teach Dispatch a site of your own, such as a photo server or a page you made. Share then knows what to play from it.' }),
    list, status, form, editor, files, file);
  const others = [list, form, files];
  let sites = await savedSites(browser);
  const say = text => { status.textContent = text; };

  const store = async next => {
    try { await saveSites(browser, next); } catch { say('Not saved. Chrome could not store it, so try again.'); return false; }
    sites = next;
    drawList();
    return true;
  };

  /** Chrome's access for a site goes with its last mapping, unless the station itself is there. */
  const giveBack = async mapping => {
    const { origins } = siteAccess(mapping);
    const { station } = await browser.storage.local.get('station');
    if (station && new URL(station).hostname === new URL(origins[0].replace('*', '')).hostname) return;
    if (!sites.some(text => { const other = parsed(text); return other && siteAccess(other).origins[0] === origins[0]; }))
      await browser.permissions.remove({ origins }).catch(() => {});
  };

  function drawList() {
    list.replaceChildren(...(sites.length ? [] : [el('p', { className: 'none', textContent: 'None yet. Start with one below.' })]), ...sites.map((text, i) => {
      const mapping = parsed(text), host = mapping?.pattern.host;
      // The host is enough to know it by, unless two of them share it.
      const name = host && sites.filter(other => parsed(other)?.pattern.host === host).length === 1 ? host : siteOf(text);
      const edit = el('button', { type: 'button', className: 'plain', textContent: 'Edit', onclick: () => openEditor(text, i) });
      edit.setAttribute('aria-label', `Edit ${siteOf(text)}`);
      return el('div', { className: 'row site' },
        el('div', {}, el('b', { textContent: name }), el('p', { textContent: mapping ? `Plays from ${[...new Set(mapping.play.map(source))].join(' or ')}` : 'This one has a mistake. Edit it to mend it.' })), edit);
    }));
    exportButton.hidden = !sites.length;
  }

  function drawForm() {
    const kind = el('select', { id: 'site-kind' }, ...templates.map(t => el('option', { value: t.id, textContent: t.label })));
    const address = el('input', { id: 'site-address', type: 'text', autocomplete: 'off', spellcheck: false });
    const ask = el('label', { htmlFor: 'site-address' }), help = el('p');
    const chosen = () => templates.find(t => t.id === kind.value);
    const show = () => { const t = chosen(); ask.textContent = t.ask; address.placeholder = t.example; help.textContent = t.help; };
    kind.addEventListener('change', show);
    form.replaceChildren(
      el('div', { className: 'row' }, el('label', { htmlFor: 'site-kind', textContent: 'Add a site' }), el('div', {}, kind, help)),
      el('div', { className: 'row' }, ask, el('div', { className: 'line' }, address, el('button', { textContent: 'Add' }))));
    const wrong = el('p', { role: 'alert' });
    address.addEventListener('input', () => { wrong.textContent = ''; });
    form.lastChild.lastChild.after(wrong);
    form.onsubmit = async event => {
      event.preventDefault();
      const text = address.value.trim() && chosen().make(address.value);
      let mapping = null;
      try { mapping = text && read(text); } catch { /* not an address a mapping can start with */ }
      say('');
      if (!mapping) {
        const { label, check, example } = chosen();
        wrong.textContent = !address.value.trim() ? 'Type the address first.' : `That is not ${check ? 'a web' : `${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${label}`} address. It should look like ${example}`;
        address.focus();
        return;
      }
      // One that reads the page is worth a look before it is kept.
      if (chosen().check) { openEditor(text, -1).tryIt(); return; }
      if (sites.some(other => siteOf(other) === mapping.site)) { wrong.textContent = 'You have already added that site.'; return; }
      if (await store([...sites, text])) { address.value = ''; say(`Saved. Open something at ${mapping.pattern.host} and press Share.`); }
    };
    show();
  }

  /** `draft` is a changed text to carry on with. */
  function openEditor(text, index, draft = text) {
    // One thing at a time: the list and its buttons come back when this closes.
    for (const other of others) other.hidden = true;
    editor.hidden = false;
    say('');
    const area = el('textarea', { id: 'site-text', value: draft, rows: Math.min(24, draft.split('\n').length + 1), spellcheck: false });
    const wrong = el('p', { role: 'alert' });
    const results = el('div', { className: 'results' });
    const changed = () => !editor.hidden && (index < 0 || area.value.trim() !== text.trim());
    const guard = event => { if (changed()) event.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    // What was found or wrong before a change says nothing about what is there now.
    area.addEventListener('input', () => {
      wrong.textContent = '';
      if (results.children.length) results.replaceChildren(el('p', { textContent: 'Changed since the last test. Press Test to see what it plays now.' }));
    });
    const close = () => {
      window.removeEventListener('beforeunload', guard);
      editor.hidden = true;
      for (const other of others) other.hidden = false;
      editor.replaceChildren();
    };
    /** The mapping as typed, or null with the mistake shown and its line selected. */
    const typed = () => {
      wrong.textContent = '';
      try { return read(area.value); } catch (error) {
        rules.open = true;
        wrong.textContent = error.message;
        const before = area.value.split('\n').slice(0, error.line - 1).join('\n').length;
        area.focus();
        area.setSelectionRange(before + (error.line > 1 ? 1 : 0), before + 1 + (area.value.split('\n')[error.line - 1]?.length ?? 0));
        return null;
      }
    };
    const save = el('button', { type: 'button', textContent: 'Save site', onclick: async () => {
      const mapping = typed();
      if (!mapping) return;
      if (sites.some((other, i) => i !== index && siteOf(other) === mapping.site)) { wrong.textContent = 'Another of your sites has the same address. Change one of them.'; return; }
      // Asked first: Chrome only asks while the press is fresh.
      const allowed = !readsPage(mapping) || await browser.permissions.request(siteAccess(mapping)).catch(() => false);
      const next = index < 0 ? [...sites, area.value.trim()] : sites.map((other, i) => (i === index ? area.value.trim() : other));
      const before = index < 0 ? null : parsed(sites[index]);
      if (!await store(next)) return;
      if (before) await giveBack(before);
      close();
      drawForm();
      say(allowed ? `Saved. Open something at ${mapping.pattern.host} and press Share.` : 'Saved. Without Chrome’s access, it reads a page only when you press the toolbar button or right-click there.');
    } });
    const test = el('button', { type: 'button', className: 'plain', textContent: 'Test', onclick: () => tryIt() });
    const tryIt = async () => {
      const mapping = typed();
      results.replaceChildren();
      if (!mapping) return;
      if (!await browser.permissions.request(siteAccess(mapping)).catch(() => false)) { wrong.textContent = 'To test, Chrome needs your OK to read that site.'; return; }
      const tabs = (await browser.tabs.query({ url: siteAccess(mapping).origins })).filter(tab => tab.url && matchSite(mapping, tab.url))
        .toSorted((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
      if (!tabs.length) { wrong.textContent = `Test needs the page open. Open one at ${mapping.pattern.host} in another tab, then press Test.`; return; }
      const found = await readTab(browser, tabs[0].id, mapping);
      if (!found) { wrong.textContent = 'The page did not answer. Reload it, then test again.'; return; }
      showResults(results, mapping, tabs[0], found);
      results.scrollIntoView({ block: 'nearest' });
    };
    const cancel = el('button', { type: 'button', className: 'plain', textContent: 'Cancel', onclick: () => {
      const draft = changed() && area.value;
      close();
      say('');
      if (draft) status.replaceChildren('Changes dropped. ', el('button', { type: 'button', className: 'plain', textContent: 'Undo', onclick: () => openEditor(text, index, draft) }));
    } });
    const remove = el('button', { type: 'button', className: 'plain end', textContent: 'Delete', hidden: index < 0, onclick: async () => {
      const mapping = parsed(sites[index]);
      const [gone] = [sites[index]], at = index;
      if (!await store(sites.filter((_, i) => i !== index))) return;
      if (mapping) await giveBack(mapping);
      close();
      const undo = el('button', { type: 'button', className: 'plain', textContent: 'Undo', onclick: async () => { if (await store(sites.toSpliced(at, 0, gone))) say('Back again.'); } });
      status.replaceChildren('Deleted. ', undo);
    } });
    const host = parsed(text)?.pattern.host ?? 'site';
    // A new one from a template usually works as it is, so what it finds comes first and its rules stay folded.
    const rules = el('details', { open: index >= 0 || draft !== text }, el('summary', { textContent: 'The mapping' }), area, guide());
    area.setAttribute('aria-label', `Mapping for ${host}`);
    editor.replaceChildren(el('h3', { textContent: index < 0 ? `New site: ${host}` : host }), results, wrong,
      el('div', { className: 'line' }, save, test, cancel, remove), rules);
    (index < 0 ? save : area).focus();
    editor.scrollIntoView({ block: 'nearest' });
    return { tryIt };
  }

  function showResults(results, mapping, tab, found) {
    const { steps } = applyMapping(mapping, tab.url, found);
    const row = (name, value, note) => [el('dt', { textContent: name }), el('dd', {}, el('span', { textContent: value }), ...(note ? [el('p', { textContent: note })] : []))];
    /** The rules behind a value: the choice of the template that was used, then each reading in it. */
    const by = (field, rule) => {
      const names = [...mapping[field][rule].matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
      const rules = names.filter(name => found[name]).map(name => written(mapping.read[name][found[name].rule])).join(', ');
      return rules ? `Found by ${rules}` : names.length ? 'From the page’s address' : 'As you wrote it';
    };
    const page = tab.title || tab.url;
    const unused = Object.keys(mapping.read).filter(name => !found[name] || found[name].several);
    results.replaceChildren(
      el('p', { textContent: steps.play.value ? `On “${page}”, Share would use this. Nothing was sent.` : `Nothing to play was found on “${page}”. Start the video there and test again, or change what the mapping reads.` }),
      el('dl', {},
        ...Object.entries(steps).flatMap(([field, { value, rule }]) => (value ? row(NAMES[field], field === 'play' ? value.replace(/^url:/, '') : value, by(field, rule))
          : row(NAMES[field], 'Nothing found', field === 'play' ? 'Your station would look at the page itself' : 'Your station looks for one itself'))),
        ...unused.flatMap(name => (found[name] ? row(`{${name}}`, 'More than one on the page', `${written(mapping.read[name][found[name].rule])} fits several. Name yours more exactly`)
          : row(`{${name}}`, 'Nothing found', `Tried ${mapping.read[name].map(written).join(', then ')}`)))));
  }

  exportButton.addEventListener('click', () => {
    const href = URL.createObjectURL(new Blob([joinSites(sites)], { type: 'text/plain' }));
    el('a', { href, download: 'dispatch-sites.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  });
  importButton.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const [picked] = file.files;
    if (!picked) return;
    const texts = splitSites(await picked.text());
    file.value = '';
    let mappings;
    try { mappings = texts.map(text => { try { return read(text); } catch (error) { throw new Error(`${siteOf(text)}. ${error.message}`); } }); } catch (error) {
      say(`Nothing was imported. There is a mistake in ${error.message}`);
      return;
    }
    if (!texts.length) { say('That file has no sites in it.'); return; }
    const incoming = new Set(mappings.map(mapping => mapping.site));
    const origins = [...new Set(mappings.filter(readsPage).flatMap(mapping => siteAccess(mapping).origins))];
    const allowed = !origins.length || await browser.permissions.request({ origins }).catch(() => false);
    if (await store([...sites.filter(text => !incoming.has(siteOf(text))), ...texts]))
      say(`${texts.length === 1 ? '1 site' : `${texts.length} sites`} imported.${allowed ? '' : ' Chrome will read those pages only when you press the toolbar button or right-click there.'}`);
  });

  drawList();
  drawForm();
  // The share page's “Fix mapping” leads here with the address it was about.
  const about = decodeURIComponent(location.hash.slice(1));
  const index = about ? sites.findIndex(text => { const mapping = parsed(text); return mapping && matchSite(mapping, about); }) : -1;
  if (index >= 0) openEditor(sites[index], index);
}
