import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { Button } from '@/lib/ui';
import { DayLocation } from './DayLocation.jsx';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useLogActivity } from './shared/useLogActivity.js';
import { LogReadRegion } from './shared/LogReadRegion.jsx';
import { LogTimeline } from "./LogTimeline.jsx";
import { LifePage } from "../../components/index.js";
import { formatDate } from "../../lib/format.js";
import './Log.scss';

/**
 * Full day detail view showing all sources as a timeline.
 *
 * @param {Object} props
 * @param {string} props.date - YYYY-MM-DD
 * @param {string} [props.username]
 * @param {string[]} [props.categories]
 */
export function LogDayDetail({ date, username, categories }) {
  const { enabled } = useLifeFeatures();
  const member = useLifeUsername();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const locationOwner = username || member;
  const filter = state?.filter;
  const filtered = locationOwner && filter?.owner === locationOwner && Array.isArray(filter.categories);
  const read = useLogActivity({ date, username, categories: filtered ? filter.categories : categories });

  return (
    <LogReadRegion read={read}>
      <LifePage title={formatDate(date)}>
        <div className="life-log-tools">
          {pathname !== '/life/log' && state?.fromLife &&
            <Button variant="plain" density="compact" onClick={() => navigate(-1)}>Back to {state.fromLife}</Button>}
          {filtered && <Button variant="plain" density="compact"
            onClick={() => navigate(pathname, { replace: true, state: { fromLife: state.fromLife } })}>
            Show full day
          </Button>}
          {enabled('photos') && <Link className="life-action" to="/life/log/photos" state={{ date }}>My photos from this day</Link>}
          {enabled('journal') && <Link className="life-action" to="/life/log/journal" state={{ date }}>Journal</Link>}
          {enabled('story') && <Link className="life-action" to="/life/story" state={{ compose: true, date }}>Write a memory</Link>}
        </div>
        <LogTimeline summaries={read.summaries} sources={read.sources} />
        {enabled('map') && <DayLocation key={`${locationOwner}:${date}`} username={locationOwner} date={date} />}
      </LifePage>
    </LogReadRegion>
  );
}
