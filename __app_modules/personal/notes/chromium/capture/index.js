// Nothing is saved until the person saves it. A page opens as its article in the share page; words open in Notes as a draft.
const article = ({ title, url }, context) => context.open('/share#' + new URLSearchParams({ url, ...(title?.trim() && { title: title.trim().slice(0, 300) }), to: 'note' }), { panel: true });
const draft = (text, context) => context.open('/notes?' + new URLSearchParams({ new: text }));
const quote = ({ title, url, selection }) =>
  [title, selection.trim().replace(/^/gm, '> '), url].filter(Boolean).join('\n\n');

export default {
  id: 'notes',
  menus: [
    { id: 'page', label: 'Save page as article', contexts: ['page'], run: article },
    // The words alone. `quote` is for when the source matters too.
    { id: 'text', label: 'Save selected text as note', contexts: ['selection'], run: ({ selection }, context) => draft(selection.trim(), context) },
    { id: 'quote', label: 'Save selected text and page link as note', contexts: ['selection'], run: (item, context) => draft(quote(item), context) },
  ],
};
