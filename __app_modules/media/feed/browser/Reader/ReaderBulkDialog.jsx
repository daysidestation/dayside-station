import { useEffect, useRef, useState } from 'react';
import { ConfirmModal } from '@/lib/ui/ConfirmModal.jsx';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { showFeedToast } from '../feedToasts.jsx';
import { feedQueueOwner } from '../offline/feedOfflineStore.js';
import { collectReaderChanges } from './readerBulk.js';

export default function ReaderBulkDialog({ scope, onClose, mutateItems, onApply }) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = useRef(null);
  const { action, label } = scope;
  useEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    collectReaderChanges({
      ...scope, signal: controller.signal,
      readPage: (params, signal) => DaysideAPI('/api/v1/feed/reader/stream?' + params, {}, 'GET', { signal }),
    }).then(items => {
      if (!controller.signal.aborted) setSnapshot(items);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Could not check all articles. Nothing was changed.');
    });
    return () => controller.abort();
  }, [scope]);

  async function commit() {
    if (busy || !snapshot?.length) return;
    setBusy(true);
    let done = 0;
    let pending = false;
    try {
      while (done < snapshot.length) {
        if (current.current.signal.aborted) return;
        if (scope.owner !== feedQueueOwner()) throw new Error('Session changed');
        const batch = snapshot.slice(done, done + 200);
        const result = await mutateItems(batch, action, { onApply, toast: snapshot.length <= 200 });
        if (!result) throw new Error('Session changed');
        pending ||= result.queued || result.items?.some(item => item.state?.syncStatus === 'pending');
        done += batch.length;
      }
      if (current.current.signal.aborted) return;
      if (done > 200) showFeedToast({ title: label, message: pending
        ? 'Changes saved locally. Source sync will retry.' : `${done} articles marked ${action}.` });
      onClose();
    } catch {
      setBusy(false);
      setError(`Updated ${done} of ${snapshot.length} articles. Reopen the menu to retry.`);
    }
  }

  return <ConfirmModal opened onClose={onClose} onConfirm={commit} loading={busy}
    title={`Mark all as ${action}?`} confirmLabel={`Mark all as ${action}`} confirmColor="blue"
    confirmDisabled={!snapshot?.length || !!error}
    message={error || (snapshot ? `${label} · ${snapshot.length} articles will change, including those outside this page.`
      : `Checking articles in ${label}…`)} />;
}
