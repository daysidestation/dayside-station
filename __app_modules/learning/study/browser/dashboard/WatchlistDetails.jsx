import { Button } from '@/lib/ui/Button.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import { ErrorState } from '@/lib/ui/states.jsx';
import { dateLabel, editionName, readingFor } from '../schedule.js';
import { clock } from '../Listening.jsx';

export function LessonRows({ rows, upcoming, items, onSelect, recent }) {
  return <ol className="study-rows">{rows.map(item => {
    const edition = item.editions && readingFor(item);
    const unavailable = item.status === 'unavailable' || item.available === false;
    const status = unavailable ? 'Unavailable' : item.complete ? 'Complete'
      : edition?.verse ? 'Verse ' + edition.verse : item.seconds ? clock(item.seconds) : '';
    const position = recent && item.lastPlayed ? new Date(item.lastPlayed).toLocaleDateString()
      : dateLabel(item.waitUntil || item.skipAfter) || 'Lesson ' + (items.indexOf(item) + 1);
    const detail = edition ? editionName(edition.version) : item.duration ? clock(item.duration) : '';
    return <li key={item.uid}>
      <Button bare className="study-row" disabled={upcoming || unavailable} onClick={() => onSelect(item)}>
        <span>{item.title}<small>{[position, detail].filter(Boolean).join(' · ')}</small></span>
        <small>{status}</small>
      </Button>
    </li>;
  })}</ol>;
}

export function WatchlistDetails({ group, items, onSelect, onClose, onLoadMore, loading, error }) {
  return <Sheet open={!!group} title={group?.label} placement="side" onClose={onClose}>
    {group && <LessonRows rows={group.rows} upcoming={group.id === 'upcoming'} recent={group.id === 'recent'}
      items={items} onSelect={onSelect} />}
    {error ? <ErrorState label="More lessons" error={error} onRetry={onLoadMore} />
      : onLoadMore && <Button variant="secondary" busy={loading} onClick={onLoadMore}>Load more</Button>}
  </Sheet>;
}
