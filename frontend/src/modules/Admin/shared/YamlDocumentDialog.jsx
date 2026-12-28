import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { parseDocument } from 'yaml';
import YamlEditor from './YamlEditor.jsx';
import { useUnsavedGuard } from './useUnsavedGuard.js';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';

export function documentMessage(error) {
  if (error.status === 409) return 'A newer version exists. Copy your draft before reloading.';
  return error.body?.error?.message || error.body?.message || error.message || 'Unable to update the document.';
}

export function CopyDraft({ yaml }) {
  const [label, setLabel] = useState('Copy draft');
  return <Button variant="subtle" onClick={async () => {
    try {
      await navigator.clipboard.writeText(yaml);
      setLabel('Copied');
    } catch {
      setLabel('Copy unavailable');
    }
  }}>{label}</Button>;
}

// One changed range, bounded by the common prefix and suffix. Linear even
// for large files, with the exact whitespace that will be persisted.
function ChangedLines({ original, draft }) {
  const before = original.split('\n');
  const after = draft.split('\n');
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  while (before.length > start && after.length > start && before.at(-1) === after.at(-1)) {
    before.pop();
    after.pop();
  }
  return <div style={{ maxHeight: '55dvh', overflow: 'auto' }} tabIndex={0} role="region" aria-label="YAML changes">
    <Text size="sm">Changes from line {start + 1}</Text>
    {[[before, '−', 'red'], [after, '+', 'teal']].map(([lines, sign, color]) =>
      lines.length > start && <pre key={sign} style={{ padding: 12, margin: 0, whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere', background: 'var(--mantine-color-' + color + '-light)' }}>
        {lines.slice(start).map(line => sign + ' ' + line).join('\n')}
      </pre>)}
  </div>;
}

/**
 * Mount for one document while open. Resource owners supply authorized
 * load(signal), validate(document) and save(document) operations. All use
 * { yaml, revision }, with extra domain fields available to warnings().
 */
export default function YamlDocumentDialog({ title, resource, onSaved, onClose, restore }) {
  const [source, setSource] = useState(null);
  const [draft, setDraft] = useState('');
  const [review, setReview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('loading');
  const [discard, setDiscard] = useState(null);
  const [reload, setReload] = useState(0);
  const dirty = !!source && draft !== source.yaml;
  useUnsavedGuard(dirty, { label: 'YAML document' });

  useEffect(() => {
    const request = new AbortController();
    setBusy('loading');
    setError(null);
    resource.load(request.signal).then(result => {
      if (request.signal.aborted) return;
      setSource(result);
      if (restore && !reload && result.revision !== restore.revision) {
        setError(new Error('This document changed again. Undo is unavailable.'));
      }
      setDraft(!reload && restore?.revision === result.revision ? restore.yaml : result.yaml);
      setReview(null);
    }).catch(err => {
      if (!request.signal.aborted) setError(err);
    }).finally(() => {
      if (!request.signal.aborted) setBusy('');
    });
    return () => request.abort();
  }, [resource, reload, restore?.revision, restore?.yaml]);

  function leave(action) {
    if (busy === 'saving') return;
    if (dirty) setDiscard(() => action);
    else action();
  }
  const retry = () => setReload(n => n + 1);

  async function submit() {
    if (busy || !dirty) return;
    setError(null);
    const document = { yaml: draft, revision: source.revision };
    setBusy(review ? 'saving' : 'checking');
    try {
      if (review) {
        const saved = await resource.save(document);
        onSaved(saved, source);
      } else {
        const { errors } = parseDocument(draft);
        if (errors.length) throw errors[0];
        const result = await resource.validate(document);
        setReview(resource.warnings?.(source, result) ?? []);
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy('');
    }
  }

  return <>
    <Modal opened onClose={() => leave(onClose)} title={title} size="xl" centered classNames={{ content: 'yaml-document-dialog' }}
      closeOnClickOutside={false} closeButtonProps={{ 'aria-label': 'Close YAML editor', disabled: busy === 'saving' }}>
      <Stack gap="sm">
        {error && <Alert role="alert" color="red">
          {documentMessage(error)}
          {(!source || error.status === 409) && <Group>
            {source && <CopyDraft yaml={draft} />}
            <Button variant="light" onClick={() => leave(retry)}>Reload</Button>
          </Group>}
        </Alert>}
        {busy === 'loading' && <Text role="status">Loading YAML…</Text>}
        {source && !review && <YamlEditor value={draft} readOnly={!!busy} height="55dvh"
          onChange={text => { setDraft(text); setError(null); }} />}
        {review && <>
          {review.map(warning => <Alert color="yellow" key={warning}>{warning}</Alert>)}
          <ChangedLines original={source.yaml} draft={draft} />
        </>}
        <Group justify="flex-end">
          <Button variant="subtle" disabled={!!busy} onClick={() => {
            if (review) { setReview(null); setError(null); }
            else leave(onClose);
          }}>{review ? 'Back to editing' : 'Cancel'}</Button>
          <Button disabled={!dirty || !!busy} loading={busy === 'saving' || busy === 'checking'} onClick={submit}>
            {review ? 'Save YAML' : 'Review changes'}
          </Button>
        </Group>
      </Stack>
    </Modal>
    <ConfirmModal opened={!!discard} title="Discard YAML changes?" message="This will remove your unsaved edits."
      confirmLabel="Discard" onClose={() => setDiscard(null)} onConfirm={() => { setDiscard(null); discard?.(); }} />
  </>;
}
