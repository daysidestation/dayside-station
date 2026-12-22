// Notes opens each capture as a draft; nothing is saved until the person saves it.
const draft = (text, context) => context.open('/notes?' + new URLSearchParams({ new: text }));
const page = ({ title, url }) => [title, url].filter(Boolean).join('\n\n');
const quote = ({ title, url, selection }) =>
  [title, selection.trim().replace(/^/gm, '> '), url].filter(Boolean).join('\n\n');

export default {
  id: 'notes',
  commands: [{ code: 'n', label: 'New note', fallback: true, run: draft }],
  actions: [{ label: 'Save page as note', run: (tab, context) => draft(page(tab), context) }],
  menus: [
    { id: 'page', label: 'Save page as note', contexts: ['page'], run: (item, context) => draft(page(item), context) },
    { id: 'quote', label: 'Save quote as note', contexts: ['selection'], run: (item, context) => draft(quote(item), context) },
  ],
};
