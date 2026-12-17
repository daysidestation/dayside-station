// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { annotationOwner, cacheAnnotations, cachedAnnotations, queueAnnotationMutation, flushAnnotationMutations } from '../../../../__app_modules/media/feed/browser/offline/annotationOfflineStore.js';
import { offlineKey } from '../../../../__app_modules/media/feed/browser/offline/feedOfflineStore.js';

it('Partition offline state', async () => {
  const login = (hid, sub) => localStorage.setItem('ds_token', 'h.' + btoa(JSON.stringify({
    hid, sub, sid: hid + sub, aid: hid + sub, exp: 4102444800,
  })) + '.s');
  login('one', 'sam');
  const original = annotationOwner();
  cacheAnnotations('same', [{ itemId: 'same', id: 'a' }]);
  queueAnnotationMutation({ queueId: 'a' });
  const ownerReads = cachedAnnotations('same').length;
  login('two', 'sam');
  const switchedReads = cachedAnnotations('same').length;
  const send = vi.fn();
  await flushAnnotationMutations(send);
  expect([ownerReads, switchedReads, send.mock.calls.length]).toEqual([1, 0, 0]);
  expect(() => queueAnnotationMutation({}, original)).toThrow();
  cacheAnnotations('same', [{ itemId: 'same', id: 'b' }]);
  login('one', 'sam');
  expect(cachedAnnotations('same')[0].id).toBe('a');
  login('one', 'other');
  expect(cachedAnnotations('same')).toEqual([]);
  localStorage.clear();
  expect(annotationOwner()).toBeNull();
  expect(() => queueAnnotationMutation({})).toThrow();
  expect(offlineKey('a:b', 'c', 'd')).not.toBe(offlineKey('a', 'b:c', 'd'));
});
