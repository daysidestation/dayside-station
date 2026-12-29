import { READING_ACTIONS } from '@shared-contracts/media/reading.mjs';

/** One reading activity as the station sends it. */
export const readingActivity = ({ id = 'r', workId = 'komga:1', title = 'Magazine', pages = [5, 5], total = 128, label, next,
  zoom = 1, fit = 'page', layout = 'single', actions = READING_ACTIONS } = {}) => ({
  id, schema: 'reading.session', version: 1, label: 'Reading', primary: true, focused: true, payload: { workId, page: pages[0], title },
  progress: [{ key: 'page', kind: 'pages', direction: 'up', unit: 'pages', current: pages[0], to: pages[1], total, rate: 0,
    advancing: false, contentId: workId, ...(label && { label }), ...(next && { next }) }],
  contexts: [{ schema: 'view', version: 1, payload: { zoom, fit, layout } },
    ...(actions ? [{ schema: 'controlTarget', version: 1, payload: { activityId: id, actions: [...actions, 'move'] } }] : [])],
});
