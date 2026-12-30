// browse/arrangeAddress.js
// Where Arrange is in the address: the only place that names its view and its values.
export const ARRANGE = 'arrange';

/** The arguments of `push` and `replace` for Arrange at a tab, or at one display of it. */
export const arrangeAt = (tab = null, display = null) => [ARRANGE, { ...(tab && { tab }), ...(display && { display }) }];

/** What an address of Arrange says: the open tab and the chosen display, null for none. */
export const arrangePlace = (params) => ({ tab: params.tab ?? null, display: params.display ?? null });
