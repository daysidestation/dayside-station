// Nothing is saved until the person saves it. A page opens as its article, words as a note.
const share = (fields, context) => context.open('/share#' + new URLSearchParams({ ...fields, to: 'note' }), { panel: true });
const article = ({ title, url }, context) => share({ url, ...(title?.trim() && { title: title.trim().slice(0, 300) }) }, context);

export default {
  id: 'notes',
  menus: [
    { id: 'page', label: 'Save page as article', contexts: ['page'], run: article },
    // The words alone. `quote` is for when the source matters too.
    { id: 'text', label: 'Save selected text as note', contexts: ['selection'], run: ({ selection }, context) => share({ text: selection.trim() }, context) },
    { id: 'quote', label: 'Save selected text and page link as note', contexts: ['selection'], run: (item, context) => share({ text: item.selection.trim(), source: item.url }, context) },
  ],
};
