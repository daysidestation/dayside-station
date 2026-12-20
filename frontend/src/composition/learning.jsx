import React from 'react';
import { LessonEditor, Capture } from '../../../__capabilities/learning/browser/public.mjs';
import { daysideApiResponse } from '../lib/api.mjs';
import { useUnsavedGuard } from '../modules/Admin/shared/useUnsavedGuard.js';

const base = 'api/v1/admin/content/lessons';
async function request(path, method = 'GET', data) {
  const response = await daysideApiResponse(path, {
    method,
    data,
    signal: AbortSignal.timeout(path.endsWith('/cards/scan') ? 100000 : 30000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body)
    throw Error(
      response.status === 409
        ? 'Another editor saved changes. Reopen the lesson before continuing.'
        : (body?.error ?? 'Lesson request failed (' + response.status + ')'),
    );
  return body;
}

async function raster(file) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2048 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    image.close();
  }
}

export const lessonClient = {
  list: () => request(base),
  read: (id) => request(base + '/' + id + '/draft'),
  save: (draft, expectedRevision) =>
    request(base + '/' + draft.id + '/draft', 'PUT', { draft, expectedRevision }),
  history: (id) => request(base + '/' + id + '/history'),
  published: (id, revision) => request(base + '/' + id + '/published/' + revision),
  preview: (id) => request(base + '/' + id + '/preview'),
  publish: (id, expectedRevision) =>
    request(base + '/' + id + '/publish', 'POST', { expectedRevision }),
  upload: async (file) =>
    (await request(base + '/images', 'POST', { data: await raster(file) })).src,
  scan: async (file, options) =>
    request(base + '/cards/scan', 'POST', { data: await raster(file), ...options }),
  ...Object.fromEntries(
    ['print', 'view', 'crop', 'voice'].map((action) => [
      action,
      (data) => request(base + '/cards/' + action, 'POST', data),
    ]),
  ),
  async search(text, image) {
    const query = new URLSearchParams({ text, take: '20' });
    if (image === undefined) query.set('source', 'plex');
    const { items } = await request('api/v1/content/query/search?' + query);
    return items.map((item) => {
      const id = item.id ?? item.source + ':' + item.localId;
      return {
        id,
        title: item.title,
        src:
          '/api/v1/' +
          (image ? 'display' : 'stream') +
          '/' +
          id.split('/').map(encodeURIComponent).join('/'),
      };
    });
  },
};

function Guard({ dirty }) {
  useUnsavedGuard(dirty, { label: 'Lesson' });
  return null;
}
function Cards(props) {
  return <Capture {...props} client={lessonClient} />;
}
export function LearningAdmin() {
  return <LessonEditor client={lessonClient} Guard={Guard} Extensions={Cards} />;
}
