import { useApiResource } from '#frontend/lib/hooks/useApiResource.js';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

function CalendarShape() {
  return <div aria-hidden="true"><SkeletonText /><SkeletonText /><SkeletonText width="65%" /></div>;
}

export default function Calendar() {
  const { data, error, loading, reload, revalidating } = useApiResource('/api/v1/home/calendar');
  return <div>
    <h2>Calendar</h2>
    <DataSlot componentId="Calendar" regionId="entries" name="calendar" placeholder={CalendarShape}
      outcome={dataOutcome({ data, error, loading })} refreshing={revalidating}
      refreshFailed={!!error && data != null} onRetry={reload} empty={<p>No events</p>}>
      <div>{JSON.stringify(data)}</div>
    </DataSlot>
  </div>;
}
