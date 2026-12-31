import { takeText } from './take-text.js';
import { takePicture } from './take-picture.js';

// Nothing is saved until the person saves it. A page opens as its article, words as a note.
const share = (fields, context, carry = null) => context.open('/share#' + new URLSearchParams({ ...fields, to: 'note' }), { panel: true, carry });
const words = async (item, context, fields = {}) => { const { text, carry } = await takeText(item, context); return share({ text, ...fields }, context, carry); };
const article = ({ title, url }, context) => share({ url, ...(title?.trim() && { title: title.trim().slice(0, 300) }) }, context);
/** The picture itself goes along: its address often means nothing outside the page it is in, as in a chat. */
async function picture(item, context) {
  const carry = await takePicture(item, context);
  const title = item.title?.trim().slice(0, 300);
  return context.open('/share#' + new URLSearchParams({ picture: '1', ...(/^https?:/i.test(item.url) && item.url.length <= 2048 && { source: item.url }), ...(title && { title }) }), { panel: true, carry });
}

export default {
  id: 'notes',
  menus: [
    { id: 'picture', label: 'Save picture as note', contexts: ['image'], run: picture },
    { id: 'page', label: 'Save page as article', contexts: ['page'], run: article },
    // The words alone. `quote` is for when the source matters too.
    { id: 'text', label: 'Save selected text as note', contexts: ['selection'], run: (item, context) => words(item, context) },
    { id: 'quote', label: 'Save selected text and page link as note', contexts: ['selection'], run: (item, context) => words(item, context, { source: item.url }) },
  ],
};
