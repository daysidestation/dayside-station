// browse/ArrangeNotices.jsx
// What became of the last change on Arrange: done, with Undo, or not saved, with a way to
// try again. It stays until it is answered, on every page: a change can be made from any
// title's menu, and whoever leaves Arrange still sees what became of the last one.
import React from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { Toast, ToastRegion } from '@/lib/ui/Toast.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useArranging, useUnsavedWarning } from './useArrange.js';

function Problem({ problem, waiting, onRetry, onDrop }) {
  const { edit, why, gone } = problem;
  const what = edit.kind === 'undo' ? `Not undone: ${edit.say}.` : `Not saved: ${edit.say}.`;
  return (
    <Toast tone="error" message={<>{what} {why}{waiting > 0 && ` ${waiting} more change${waiting === 1 ? ' waits' : 's wait'} for this.`}</>}>
      {!gone && <Button variant="secondary" density="compact" onClick={onRetry}>Try again</Button>}
      <Button variant="plain" density="compact" onClick={onDrop}>{edit.kind === 'undo' ? 'Leave it' : 'Drop this change'}</Button>
    </Toast>
  );
}

/** What was done; after an undo also what the next one undoes. */
const wordsOf = ({ say, undone, next }) => (undone ? `Undone: ${say}.${next ? ` Before that: ${next.say}.` : ''}` : say);

function Notices({ visit }) {
  const { edits, problem, done, undo, retry, drop, dismiss } = useArranging(visit);
  useUnsavedWarning(edits.length > 0);
  return (
    <>
      {problem && <Problem problem={problem} waiting={edits.length - 1} onRetry={retry} onDrop={drop} />}
      {done && (
        <Toast tone="success" message={wordsOf(done)}>
          {done.next && <Button variant="plain" density="compact" aria-label={`Undo: ${done.next.say}`} onClick={undo}>Undo</Button>}
          <Button variant="plain" density="compact" aria-label="Close this notice" onClick={dismiss}><UiIcon name="close" /></Button>
        </Toast>
      )}
    </>
  );
}

/** Of the household's displays and of this person's own. */
export function ArrangeNotices({ visit }) {
  return (
    <ToastRegion label="Changes to what is on display">
      <Notices visit={visit} />
      <Notices visit={visit.mine} />
    </ToastRegion>
  );
}

export default ArrangeNotices;
