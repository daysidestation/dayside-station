import React, { useState, useMemo, useEffect } from 'react';
import { agendaClient } from '../../../__app_modules/household/agenda/browser/admin.mjs';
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
      response.status === 403
        ? 'Sign in to an authorized household account or ask the reviewer to restore access.'
        : response.status === 409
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

function Schedule({ id, revision }) {
  const [choices, setChoices] = useState([]);
  const [problem, setProblem] = useState('');
  return (
    <section>
      <button
        onClick={() =>
          agendaClient
            .seriesList()
            .then(({ document }) =>
              setChoices(document.series.filter((s) => s.document.status !== 'archived')),
            )
            .catch((e) => setProblem(e.message))
        }
      >
        Add to Agenda
      </button>
      {choices.map(({ document: d }) => (
        <a
          key={d.series_id}
          href={
            '/admin/content/agendas/' +
            encodeURIComponent(d.series_id) +
            '?lesson=' +
            id +
            '&revision=' +
            revision
          }
        >
          {d.title || d.series_id}
        </a>
      ))}
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}
async function asset(src, id) {
  const res = await daysideApiResponse(src.slice(1) + '?draft=' + encodeURIComponent(id), { method: 'GET' });
  if (!res.ok) throw Error('Unavailable media');
  return res.blob();
}
export const lessonClient = {
  asset,
  students: () => request(base + '/students'),
  get captureId() {
    const id = new URLSearchParams(window.location.search).get('capture');
    return /^[a-zA-Z0-9_-]{1,128}$/.test(id || '') ? id : null;
  },
  get batch() {
    return new URLSearchParams(window.location.search).get('batch');
  },
  captureUrl: (id, batch) =>
    location.origin + '/admin/content/lessons?capture=' + id + (batch ? '&batch=' + batch : ''),
  sendBack: (id, expectedRevision, message, beatId) =>
    request(base + '/' + id + '/return', 'POST', { expectedRevision, message, beatId }),
  schedule: (id, revision) => <Schedule id={id} revision={revision} />,
  list: () => request(base),
  read: (id) => request(base + '/' + id + '/draft'),
  save: (draft, expectedRevision) =>
    request(base + '/' + draft.id + '/draft', 'PUT', { draft, expectedRevision }),
  history: (id) => request(base + '/' + id + '/history'),
  published: (id, revision) => request(base + '/' + id + '/published/' + revision),
  preview: (id) => request(base + '/' + id + '/preview'),
  publish: (id, expectedRevision) =>
    request(base + '/' + id + '/publish', 'POST', { expectedRevision, confirmed: true }),
  upload: async (file) => (await request(base + '/images', 'POST', { data: await raster(file) })).src,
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
          '/api/v1/' + (image ? 'display' : 'stream') + '/' + id.split('/').map(encodeURIComponent).join('/'),
      };
    });
  },
};

function Guard({ dirty }) {
  useUnsavedGuard(dirty, { label: 'Lesson' });
  return null;
}
function Cards(props) {
  return <Capture {...props} />;
}
const school = 'api/v1/learning/preparation';
export function MyLessons({ learnerId }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const client = useMemo(
    () => ({
      student: true,
      asset,
      setBusy,
      list: async () => (await request(school)).filter((r) => r.student === learnerId),
      history: async () => [],
      read: (id) => request(school + '/' + id),
      save: (draft, expectedRevision) => request(school + '/' + draft.id, 'PUT', { draft, expectedRevision }),
      submit: (id, expectedRevision) => request(school + '/' + id + '/submit', 'POST', { expectedRevision }),
      sources: (id, expectedRevision, term) =>
        request(school + '/' + id + '/search', 'POST', { expectedRevision, term }),
      upload: async (file, id, expectedRevision) =>
        (await request(school + '/' + id + '/image', 'POST', { expectedRevision, data: await raster(file) }))
          .src,
      voice: async (data, id, expectedRevision) =>
        (await request(school + '/' + id + '/voice', 'POST', { expectedRevision, ...data })).src,
    }),
    [learnerId],
  );
  const [assigned, setAssigned] = useState(null);
  useEffect(() => {
    if (!learnerId || open) return;
    let active = true;
    client.list().then(rows => {
      if (active) setAssigned(rows.length ? learnerId : null);
    }).catch(() => { if (active) setAssigned(null); });
    return () => { active = false; };
  }, [client, learnerId, open]);
  if (!learnerId || assigned !== learnerId) return null;
  if (!open)
    return (
      <button className="my-lessons" onClick={() => setOpen(true)}>
        My lessons
      </button>
    );
  return (
    <div className="my-lessons-workspace">
      <button disabled={busy} onClick={() => setOpen(false)}>
        {busy ? 'Saving your lesson…' : 'Back to School'}
      </button>
      <LessonEditor client={client} Extensions={Cards} />
    </div>
  );
}
export function LearningAdmin() {
  return <LessonEditor client={lessonClient} Guard={Guard} Extensions={Cards} />;
}
