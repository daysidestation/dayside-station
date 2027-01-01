import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Group, Stack } from '@mantine/core';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { invalidateApiResources } from '../../../../frontend/src/lib/hooks/useApiResource.js';
import { useUnsavedGuard } from '../../../../frontend/src/modules/Admin/shared/useUnsavedGuard.js';
import YamlDocumentDialog, { CopyDraft, documentMessage } from '../../../../frontend/src/modules/Admin/shared/YamlDocumentDialog.jsx';
import { listRoute } from '../../portable/list-route.mjs';
import { editSchedule, scheduleWarnings } from './watchlistSchedule.js';
import ScriptureSchedule from './ScriptureSchedule.jsx';
import './WatchlistWorkspace.scss';

const base = '/api/v1/admin/content/lists/watchlists';
const editors = { scripture: ScriptureSchedule };

function forWatchlist(name) {
  const path = base + '/' + encodeURIComponent(name) + '/document';
  return {
    load: signal => DaysideAPI(path, {}, 'GET', { signal }),
    validate: (document, signal) => DaysideAPI(path + '/preview', document, 'POST', { signal }),
    warnings: (original, next) => scheduleWarnings(original.schedule, next.schedule),
    save: async document => {
      const result = await DaysideAPI(path, document, 'PUT');
      invalidateApiResources(key => key === base || key === listRoute('watchlist:' + name));
      return result;
    },
  };
}

export default function WatchlistWorkspace({ name, children }) {
  const resource = useMemo(() => forWatchlist(name), [name]);
  const [source, setSource] = useState(null);
  const [mode, setMode] = useState('auto');
  const [openUid, setOpenUid] = useState(null);
  const [yamlOpen, setYamlOpen] = useState(false);
  const [previous, setPrevious] = useState(null);
  const [error, setError] = useState(null);
  const [load, setLoad] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    setReady(false);
    setError(null);
    resource.load(ctrl.signal).then(data => {
      if (!ctrl.signal.aborted) setSource(data);
    }).catch(err => {
      if (!ctrl.signal.aborted) { setSource(null); setError(err); }
    }).finally(() => {
      if (!ctrl.signal.aborted) setReady(true);
    });
    return () => ctrl.abort();
  }, [resource, load]);

  function reload() {
    setPrevious(null);
    setLoad(n => n + 1);
  }

  function saved(next, before) {
    setYamlOpen(false);
    setPrevious(before);
    setSource(next);
    setOpenUid(null);
  }

  if (!ready) return <DataSlot componentId="WatchlistWorkspace" regionId="content" name="watchlist" outcome="loading"
    placeholder={WatchlistWorkspaceShape} role="status" aria-label="Loading watchlist" />;
  const schedule = source?.schedule;
  const Editor = schedule?.eligible && editors.scripture;
  const showSchedule = Editor && (mode === 'schedule' || (mode === 'auto' && schedule.presentation !== 'standard'));
  return <>
    {showSchedule
      ? <EditorDraft {...{ Editor, source, resource, saved, reload, previous }}
          openYaml={() => setYamlOpen(true)}
          openStandard={uid => { setOpenUid(uid); setMode('list'); }} />
      : <Stack gap="xs" className="lists-view">
          {error && <Alert role="alert" color="yellow">
            <Group>Schedule settings could not load. <Button variant="subtle" onClick={reload}>Retry</Button></Group>
          </Alert>}
          {!Editor && schedule?.presentation === 'scripture' &&
            <Alert color="yellow">{schedule.reason || 'This watchlist does not support scheduled scripture study.'}</Alert>}
          {previous && <Group gap="xs">
            <span role="status">Watchlist saved.</span>
            <Button variant="subtle" onClick={() => setYamlOpen('restore')}>Undo save…</Button>
          </Group>}
          {children({
            key: source?.revision, openUid,
            openYaml: () => setYamlOpen(true),
            openSchedule: Editor ? () => { setMode('schedule'); reload(); } : null,
          })}
        </Stack>}
    {yamlOpen && <YamlDocumentDialog title={'Edit YAML · ' + (schedule?.title || name)} resource={resource}
      restore={yamlOpen === 'restore' ? { yaml: previous.yaml, revision: source.revision } : null}
      onSaved={saved} onClose={() => setYamlOpen(false)} />}
  </>;
}

function EditorDraft({ Editor, source, resource, saved, reload, previous, openYaml, openStandard }) {
  // Store the source text of each step. Undo restores comments and styles too.
  const [history, setHistory] = useState([]);
  const [date, setDate] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const dirty = history.length > 0;
  const yaml = history.at(-1) ?? source.yaml;
  const request = useMemo(() => ({ yaml, revision: source.revision, date: date || undefined }), [source, yaml, date, retry]);
  const custom = dirty || !!date;
  const pending = custom && preview?.request !== request;
  const schedule = custom && preview?.revision === source.revision ? preview.schedule : source.schedule;
  useUnsavedGuard(dirty, { label: 'Watchlist schedule' });

  useEffect(() => {
    if (!custom) return;
    const controller = new AbortController();
    resource.validate(request, controller.signal).then(data => {
      if (!controller.signal.aborted) setPreview({ request, revision: source.revision, schedule: data.schedule });
    }).catch(err => {
      if (!controller.signal.aborted) setError(err);
    });
    return () => controller.abort();
  }, [custom, request, resource, source.revision]);

  function edit(change) {
    if (pending || saving) return;
    setError(null);
    try {
      const next = editSchedule(yaml, change);
      if (next !== yaml) setHistory([...history.slice(-19), next]);
    } catch (err) { setError(err); }
  }

  async function save() {
    if (pending || !dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await resource.save({ yaml, revision: source.revision });
      setHistory([]);
      setDate('');
      setPreview(null);
      saved(next, source);
    } catch (err) { setError(err); }
    finally { setSaving(false); }
  }

  const abandon = () => {
    if (error?.status === 409) reload();
    setError(null);
    setHistory([]);
  };
  return <div className="watchlist-workspace">
    {error && <Alert role="alert" color="red">
      {documentMessage(error)}
      <Group>
        {dirty && <CopyDraft yaml={yaml} />}
        {!dirty && <Button variant="light" onClick={reload}>Reload</Button>}
        {pending && <Button variant="subtle" onClick={() => { setError(null); setRetry(n => n + 1); }}>Retry preview</Button>}
      </Group>
    </Alert>}
    {dirty && <div className="watchlist-save">
      <Group justify="space-between" gap="xs">
        <strong>Unsaved schedule</strong>
        <Group gap="xs">
          <Button variant="subtle" disabled={saving} onClick={() => { setError(null); setHistory(history.slice(0, -1)); }}>Undo</Button>
          <Button variant="subtle" disabled={saving} onClick={abandon}>{error?.status === 409 ? 'Discard and reload' : 'Discard'}</Button>
          <Button disabled={pending || !schedule.eligible} loading={saving} onClick={save}>Save</Button>
        </Group>
      </Group>
      {!pending && scheduleWarnings(source.schedule, schedule).map(message => <div key={message}>{message}</div>)}
    </div>}
    {!dirty && previous && <Group gap="xs">
      <span role="status">Watchlist saved.</span>
      <Button variant="subtle" onClick={() => setHistory([previous.yaml])}>Undo save</Button>
    </Group>}
    <Editor {...{ schedule, edit, dirty, openYaml, openStandard, pending, saving }}
      previewDate={date} onDate={next => { setError(null); setDate(next); }} />
  </div>;
}

function WatchlistWorkspaceShape() {
  return <ListShape count={4} icon="cover" detail trailing />;
}
