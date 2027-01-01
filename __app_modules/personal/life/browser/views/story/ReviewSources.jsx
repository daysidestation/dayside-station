import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { IconCheck } from '@tabler/icons-react';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { Button, DataSlot, dataOutcome } from '@/lib/ui';
import { StoryItemsShape, StoryListShape } from './StoryShapes.jsx';
import { useReviews } from '../../hooks/useReviews.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { formatDate } from '../../lib/format.js';
import { sourceLabel } from '../log/shared/SourceIcon.jsx';
import { refId, reviewDates } from '../review/reviewText.js';

const account = () => getUser()?.sub ?? null;
const textOf = value => typeof value === 'string' ? value.trim() : '';
const isDay = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !!formatDate(value);
const privateSources = new Set(['journalist', 'journal', 'notes', 'note']);
const mapSources = new Set(['location-waypoints', 'location', 'checkins', 'map']);

// Keep review identifiers, references, decisions and letters out of the draft.
// A linked answer follows the same eligibility rules as its moment.
function excerpts({ review, unavailable = [] }, position, mapEnabled) {
  const gone = new Set(unavailable);
  const eligible = new Set();
  const items = [];
  function add(key, label, text, date) {
    if (text) items.push({
      key: 'review:' + position + ':' + key, kind: 'review', label, text, ...(isDay(date) && { date }),
    });
  }
  (review.materials ?? []).forEach((moment, index) => {
    const ref = moment?.ref;
    if (moment?.kept !== 'yes' || gone.has(index) || ref?.context !== 'lifelog' || !isDay(ref.date)) return;
    const source = textOf(ref.source).toLowerCase();
    if (!source || privateSources.has(source) || (!mapEnabled && mapSources.has(source))) return;
    eligible.add(refId(ref));
    add('moment:' + index, 'Kept · ' + sourceLabel(source), textOf(moment.correction) || textOf(moment.label), ref.date);
  });
  (review.responses ?? []).forEach((answer, index) => {
    if (answer?.basis !== 'added' && answer?.basis !== 'evidence') return;
    if (answer.materialRef != null && !eligible.has(refId(answer.materialRef))) return;
    add('answer:' + index, answer.basis === 'added' ? 'Moment you added' : 'What mattered',
      textOf(answer.text), answer.materialRef?.date ?? answer.occurredOn);
  });
  return items;
}

function SealedSources({ renderItems, mapEnabled }) {
  const { reviews, status, refresh, refreshFailed, api } = useReviews();
  const [selected, setSelected] = useState(null);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  async function open(row, index) {
    const token = ++request.current;
    setSelected({ id: row.id, index });
    try {
      const result = await api.load(row.id);
      if (token !== request.current) return;
      if (result.review?.status !== 'sealed' || result.review.id !== row.id) throw new Error('Unavailable review');
      setSelected({ id: row.id, index, items: excerpts(result, index, mapEnabled) });
    } catch {
      if (token === request.current) setSelected({ id: row.id, index, error: true });
    }
  }

  const sealed = reviews.filter(row => row.status === 'sealed');
  const outcome = dataOutcome({ data: status === 'ready' ? sealed : null, error: status !== 'loading' });
  const active = selected && sealed[selected.index]?.id === selected.id ? selected : null;
  return <DataSlot componentId="SealedSources" regionId="StoryList" name="your reviews" outcome={outcome} placeholder={StoryListShape}
    onRetry={refresh} refreshFailed={refreshFailed}
    refused={status === 'signin' ? <>Sign in to read your reviews. <Button variant="plain" density="compact" onClick={refresh}>Retry</Button></> : null}
    empty={<p role="status" className="life-muted">Seal a review in Reflect to use it here.</p>}>
    <div role="group" aria-label="Sealed reviews">
      {sealed.map((row, index) => <Button variant="plain" density="compact" wrapLabel={false} key={row.id} className="life-story__row"
        aria-pressed={active?.index === index} onClick={() => open(row, index)}>
        <span>{active?.index === index && <IconCheck size={16} aria-hidden />} {row.question}</span>
        <span className="life-muted">{reviewDates(row.period)}</span>
      </Button>)}
    </div>
    {active && <DataSlot componentId="SealedSources" regionId="StoryItems" name="review excerpts" outcome={dataOutcome({ data: active.items, error: active.error })}
      placeholder={StoryItemsShape} onRetry={() => open(sealed[active.index], active.index)}
      empty={<p role="status" className="life-muted">No available moments or reflections in this review.</p>}>
      {active.items?.length > 0 && renderItems(active.items)}
    </DataSlot>}
  </DataSlot>;
}

export function ReviewSources({ renderItems }) {
  const member = useLifeUsername();
  const signedIn = useSyncExternalStore(subscribeToken, account);
  const { enabled } = useLifeFeatures();
  if (!signedIn || member !== signedIn || !enabled('review')) return null;
  const mapEnabled = enabled('map');
  return <SealedSources key={member + ':' + mapEnabled} mapEnabled={mapEnabled} renderItems={renderItems} />;
}
