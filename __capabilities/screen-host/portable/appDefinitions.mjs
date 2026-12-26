/**
 * What the server needs to know about each screen app: its label and, for an
 * app that takes one, its parameter. The browser registry
 * (`frontend/src/lib/appRegistry.js`) adds the component and icon; a test keeps
 * the two in step with `SCREEN_APP_IDS`.
 */
export const SCREEN_APP_DEFINITIONS = Object.freeze({
  webcam: { label: 'Webcam', param: null },
  videocall: { label: 'Video Call', param: { name: 'device' } },
  'screen-view': { label: 'Shared Screen', param: { name: 'device' } },
  gratitude: { label: 'Gratitude & Hope', param: null },
  wrapup: { label: 'Wrap Up', param: null },
  office_off: { label: 'Office Off', param: null },
  keycode: { label: 'Key Test', param: null },
  'family-selector': { label: 'Family Selector', param: { name: 'winner', options: 'household' } },
  glympse: { label: 'Glympse', param: { name: 'id' } },
  websocket: { label: 'WebSocket', param: { name: 'topic' } },
  'weekly-review': { label: 'Weekly Review', param: null },
  'party-games': { label: 'Party Games', param: { name: 'definitionId' } },
  lesson: { label: 'Lesson', param: { name: 'lessonPath' } },
  school: { label: 'School', param: null },
  controllers: { label: 'Controllers', param: null },
  bank: { label: 'Bank', param: { name: 'person' } },
});
