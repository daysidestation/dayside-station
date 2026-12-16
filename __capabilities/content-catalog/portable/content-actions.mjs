/**
 * Content-catalog's action vocabulary, for every owner that reads or writes a
 * content action (play this, open that). Two published lists:
 *
 * - CONTENT_ACTION_KEYS: the keys a content expression names its action by
 *   (`ContentExpression`: `?play=<id>`, `{open: <id>}`).
 * - LIST_ITEM_ACTION_KEYS: the keys a list item carries its target under, in the
 *   order a list reads them when an item names more than one (the list codec:
 *   `normalizeListItem`, `extractContentId`). A list item can `launch`; it never
 *   `read`s.
 *
 * The actions a participant launch takes are `LAUNCH_ACTIONS`, in participant-launch.mjs.
 */
export const CONTENT_ACTION_KEYS = Object.freeze(['play', 'queue', 'list', 'open', 'display', 'read']);

export const LIST_ITEM_ACTION_KEYS = Object.freeze(['play', 'queue', 'list', 'display', 'launch', 'open']);
