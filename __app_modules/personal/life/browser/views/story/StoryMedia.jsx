import { accessDenied } from '../../lib/accessDenied.js';
import { useEffect, useState } from 'react';
import { Button, DataSlot, dataOutcome } from '@/lib/ui';
import { StoryItemsShape, StoryPhotosShape } from './StoryShapes.jsx';
import { daysideApiResponse } from '@/lib/api.mjs';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { formatDate } from '../../lib/format.js';
import { entriesFrom } from '../log/journalEntries.js';
import { ASSET, dateOf, media, resourcePath, video } from '../log/photoResources.js';

const validDay = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && !!formatDate(date);

function Notice({ retry, children }) {
  return <p role="status" className="life-muted">
    {children}{retry && <> <Button variant="plain" density="compact" onClick={retry}>Retry</Button></>}
  </p>;
}

function MediaItems({ name, placeholder, items, error, retry, renderItems }) {
  const outcome = dataOutcome({ data: items, error });
  return <DataSlot componentId="MediaItems" regionId="placeholder" name={name} outcome={outcome} placeholder={placeholder} onRetry={retry}
    header={outcome === 'loading' && <span role="status" className="life-story__status">Loading {name}…</span>}
    refused={error === 'signin' ? <>Sign in to read your journal. <Button variant="plain" density="compact" onClick={retry}>Retry</Button></> : null}
    empty={<Notice retry={retry}>No {name} for this day.</Notice>}
    refreshFailed={!!error && !!items}>
    {items?.length > 0 && renderItems(items)}
  </DataSlot>;
}

export function JournalSources({ date, renderItems }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);
  useEffect(() => {
    if (!validDay(date)) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const response = await daysideApiResponse('/api/v1/journalist/journal', { signal });
      if (!response.ok) throw new Error('Journal unavailable', { cause: response.status });
      const text = await response.text();
      if (signal.aborted) return;
      // The signed-in export uses US long dates. Keep only this day's entries in state.
      const heading = new Date(date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'full' });
      const items = entriesFrom(text)
        .filter(day => day.date.trim() === heading || day.date.trim() === date)
        .flatMap(day => day.entries)
        .map((line, i) => ({
          key: 'journal:' + date + ':' + i, label: 'Journal entry ' + (i + 1), kind: 'journal', date,
          text: line.replace(/^\*([^*]+)\*:\s/, '$1 · '),
        }));
      setResult({ date, attempt, items });
    }
    load().catch(error => {
      if (!signal.aborted) setResult({ date, attempt, error: [401, 403].includes(error?.cause)
        ? 'signin' : 'failed' });
    });
    return () => controller.abort();
  }, [date, attempt]);

  if (!validDay(date)) return <Notice>Choose a day to see journal entries.</Notice>;
  const current = result?.date === date && result.attempt === attempt ? result : null;
  return <MediaItems name="journal entries" placeholder={StoryItemsShape} items={current?.items}
    error={current?.error} retry={retry} renderItems={renderItems} />;
}

function photoPath(date) {
  if (!validDay(date)) return null;
  const [path, query] = resourcePath('Recent', null, '', date).split('?');
  const params = new URLSearchParams(query);
  params.delete('withExif');
  params.delete('withPeople');
  return path + '?' + params;
}

function photosOnDay(assets, date) {
  const items = new Map();
  for (const item of assets) {
    if (typeof item?.id !== 'string' || !ASSET.test(item.id) || items.has(item.id)) continue;
    const meta = item.metadata;
    if (item.isHidden || meta?.isHidden || video(item)) continue;
    if (typeof (meta?.localDateTime || meta?.capturedAt) !== 'string' || dateOf(item) !== date) continue;
    const filename = typeof item.title === 'string' && item.title.split(/[\\/]/).pop().trim();
    const label = filename || 'Photo ' + (items.size + 1);
    const caption = meta.caption || item.caption;
    const text = ['Photo', label, typeof caption === 'string' && caption.trim()].filter(Boolean).join(' · ');
    items.set(item.id, { key: 'photo:' + item.id, label, kind: 'photo', date, text, thumbnail: media(item) });
  }
  return [...items.values()];
}

export function PhotoSources({ date, renderItems }) {
  const path = photoPath(date);
  const { data, hasResult, error, reload } = useApiResource(path, {
    label: 'story photos', dedupe: false, clearDataOnError: accessDenied,
  });
  if (!path) return <Notice>Choose a day to see photos.</Notice>;
  const items = (hasResult ?? data != null) ? photosOnDay(Array.isArray(data?.items) ? data.items : [], date) : null;
  const incomplete = !items?.length && data?.warnings?.length;
  return <MediaItems name="photos" placeholder={StoryPhotosShape} items={incomplete ? null : items}
    error={error || incomplete} retry={reload} renderItems={renderItems} />;
}
