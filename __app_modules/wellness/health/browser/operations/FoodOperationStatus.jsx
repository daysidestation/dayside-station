import { Button } from '@mantine/core';
import { BUCKETS } from "../today/mealBuckets.js";
import { CaptureProgress } from '../today/CaptureProgress.jsx';
import { normalizeFoodOperationResult } from './healthOperationResults.js';
import { useHealthOperations } from './HealthOperationsProvider.jsx';
// A transport error is for the logs. The person gets a sentence.
const operationErrorText = error => (/^(HTTP \d|Unreadable response|Network error)|^\s*[{[<]/.test(error) ? 'That did not go through.' : error);

function destinationNotice(operation) {
  const destination = operation.normalizedResult?.destination;
  if (operation.reported || !destination) return null;
  const meal = destination.bucket !== operation.bucket
    ? BUCKETS.find(bucket => bucket.id === destination.bucket)?.label || destination.bucket : null;
  const date = destination.date !== operation.date ? destination.date : null;
  return [meal, date].filter(Boolean).join(' ');
}

export function hasFoodOperationStatus(operation) {
  return operation.phase !== 'succeeded' || Boolean(destinationNotice(operation));
}

export function FoodOperationStatus({ operation, active }) {
  const context = useHealthOperations();
  if (operation.phase === 'succeeded') {
    const notice = destinationNotice(operation);
    if (!notice) return null;
    return <p role="status">Added to {notice}
      <Button size="compact-xs" variant="subtle" onClick={() => context.store.discard(operation.id, { descendants: operation.resumable })}>Dismiss</Button></p>;
  }
  const acknowledged = operation.response && normalizeFoodOperationResult(operation, operation.response).outcome === 'committed';
  if (operation.revoked) {
    return acknowledged && operation.error ? <div role="alert" className="health-row__error">
      Saved changes need a fresh read.
      <Button size="compact-xs" onClick={() => context.retry(operation.id).catch(() => {})}>Retry refresh</Button>
    </div> : null;
  }
  const text = (operation.kind === 'sentence' ? operation.request?.body?.content : operation.label) || 'Food';
  if (operation.error) return <div role="alert" className="health-row__error">
    <span>{text}: {operationErrorText(operation.error)}</span>
    {operation.response?.clarification?.choices?.map(choice => <Button key={choice.id} size="compact-xs" onClick={() => {
      const id = context.submitSentence({ text, date: operation.date, bucket: operation.bucket, clarification: choice.id });
      if (id) context.store.discard(operation.id, { descendants: operation.resumable });
    }}>{choice.label}</Button>)}
    {operation.phase !== 'conflict' && (!operation.response || acknowledged || operation.resumable) && <Button size="compact-xs" onClick={() => context.retry(operation.id).catch(() => {})}>{acknowledged ? 'Retry refresh' : 'Retry'}</Button>}
    {/* Always dismissible: when the food was already saved and only the refresh failed, hiding the banner loses nothing, and a banner with no way off the screen is worse than a stale one. */}
    <Button size="compact-xs" variant="subtle" onClick={() => context.store.discard(operation.id, { descendants: operation.resumable })}>Dismiss</Button>
  </div>;
  return <CaptureProgress startedAt={operation.startedAt} label="Food analysis" text={text} active={active} />;
}
