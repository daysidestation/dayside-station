import { mergeRows } from '../../../shared/registration/generated/legacy.mjs';
import { launchDefinitions, launchOrder } from '../../../shared/registration/generated/catalog.mjs';

/**
 * What the server needs to know about each screen app: its label and, for an
 * app that takes one, its parameter. The browser registry
 * (`frontend/src/lib/appRegistry.js`) adds the component and icon; a test keeps
 * the two in step with `SCREEN_APP_IDS`.
 */
const legacy = {
  webcam: { order: 0, label: 'Webcam', param: null },
  gratitude: { order: 3, label: 'Gratitude & Hope', param: null },
  wrapup: { order: 4, label: 'Wrap Up', param: null },
  office_off: { order: 5, label: 'Office Off', param: null },
  keycode: { order: 6, label: 'Key Test', param: null },
  'family-selector': { order: 7, label: 'Family Selector', param: { name: 'winner', options: 'household' } },
  glympse: { order: 8, label: 'Glympse', param: { name: 'id' } },
  websocket: { order: 9, label: 'WebSocket', param: { name: 'topic' } },
  'weekly-review': { order: 10, label: 'Weekly Review', param: null },
  'party-games': { order: 11, label: 'Party Games', param: { name: 'definitionId' } },
  lesson: { order: 12, label: 'Lesson', param: { name: 'lessonPath' } },
  school: { order: 13, label: 'School', param: null },
  controllers: { order: 14, label: 'Controllers', param: null },
  bank: { order: 15, label: 'Bank', param: { name: 'person' } },
};

const rows = mergeRows(Object.entries(legacy), Object.entries(launchDefinitions),
  ([id]) => id, ([id, row]) => row.order ?? launchOrder[id]);
export const SCREEN_APP_DEFINITIONS = Object.freeze(Object.fromEntries(
  rows.map(([id, {order, ...definition}]) => [id, definition]),
));
