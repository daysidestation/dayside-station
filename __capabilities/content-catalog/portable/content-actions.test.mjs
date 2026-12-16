import { describe, expect, it } from 'vitest';
import { CONTENT_ACTION_KEYS, LIST_ITEM_ACTION_KEYS } from './content-actions.mjs';
import { LAUNCH_ACTIONS } from './participant-launch.mjs';
import { ContentExpression } from '../server/domain/ContentExpression.mjs';
import { normalizeListItem, extractContentId } from '../server/domain/utils/listConfigCodec.mjs';

describe('content-catalog action vocabulary', () => {
  it('is the exact published lists', () => {
    expect(CONTENT_ACTION_KEYS).toEqual(['play', 'queue', 'list', 'open', 'display', 'read']);
    expect(LIST_ITEM_ACTION_KEYS).toEqual(['play', 'queue', 'list', 'display', 'launch', 'open']);
    expect(LAUNCH_ACTIONS).toEqual(['open', 'play', 'queue', 'display']);
  });

  it('every content action key is an action of a content expression', () => {
    for (const key of CONTENT_ACTION_KEYS) {
      expect(ContentExpression.fromQuery({ [key]: 'source-a:1' }).action).toBe(key);
    }
  });

  it('every list item action key is a target the list codec reads', () => {
    for (const key of LIST_ITEM_ACTION_KEYS) {
      const item = normalizeListItem({ title: 'Item', input: 'source-a:1', action: key });
      expect(Object.keys(item)).toContain(key);
      expect(extractContentId(item)).toMatch(/source-a:1|^app:1$/);
    }
  });
});
