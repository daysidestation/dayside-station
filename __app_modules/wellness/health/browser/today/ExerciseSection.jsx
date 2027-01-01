import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { ExerciseMetric, useExerciseMetric, exerciseSummary, formatExercise, PulseMark, pulseLabel } from '../history/ExerciseMetric.jsx';
import { useMemo, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconBarbell, IconMicrophone } from '@tabler/icons-react';
import { ContentDisplayUrl } from "../../../../../frontend/src/lib/api.mjs";
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { sumCounted } from "../../portable/contracts/nutrition/countedRows.mjs";
import { exerciseMinutes } from '../../portable/contracts/health/exerciseMinutes.mjs';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { isCoarsePointer, useRowPreview } from "./RowPreview.jsx";

const logger = createAppLogger('health').child('exercise');

const ESTIMATE_NOTE = 'Estimated from heart rate; not on Strava yet';
const credit = workout => `+${workout.estimated ? '~' : ''}${Math.round(workout.calories || 0)}`;

// The card behind a row: everything the row leaves out.
function ExercisePreviewContent({ workout, title, minutes, poster, memos, description }) {
  return <div className="health-row-preview health-exercise-preview">
    <div className="health-row-preview__hero health-exercise-preview__hero">
      {poster ? <img src={poster} alt="" decoding="async" /> : <IconBarbell size={32} aria-hidden="true" />}
    </div>
    <div className="health-row-preview__body">
      <p className="health-row-preview__title">{title}</p>
      <p className="health-row-preview__facts">
        {workout.startTime ? <span>{workout.startTime}</span> : null}
        {minutes > 0 ? <span>{Math.round(minutes)} min</span> : null}
        {workout.avgHeartrate > 0 ? <span>{Math.round(workout.avgHeartrate)} bpm avg</span> : null}
        <span className="health-row-preview__kcal">{credit(workout)} kcal{workout.estimated ? ' est.' : ''}</span>
      </p>
      {memos.map((text, index) => <p key={index} className="health-exercise-preview__memo">
        <IconMicrophone size={13} aria-label="Voice memo" />“{text}”</p>)}
      {description ? <p className="health-exercise-preview__description">{description}</p> : null}
    </div>
  </div>;
}

// A workout reads like a food row: poster and name on the left, minutes in the
// portion track, the credit in the kcal track. The whole row opens the session.
function ExerciseRow({ workout, linked }) {
  const [brokenPoster, setBrokenPoster] = useState(null);
  const segment = linked?.segments?.find(item => String(item.sessionId) === String(workout.homeSessionId));
  const media = segment?.media?.primary || linked?.media?.primary;
  const posterUrl = media?.grandparentId ? ContentDisplayUrl(media.grandparentId) : null;
  const poster = posterUrl && brokenPoster !== posterUrl ? posterUrl : null;
  const title = workout.title || workout.type || 'Workout';
  const minutes = workout.minutes ?? workout.duration_min;
  const pulse = workout.pulse;
  const href = linked ? `/fitness/home/session-${encodeURIComponent(linked.sessionId)}` : null;
  // What was said after the workout; the episode blurb only stands in when nothing was.
  const memos = useMemo(() => (linked?.voiceMemos || []).map(memo => memo?.transcript?.trim()).filter(Boolean), [linked]);
  const description = media?.description || null;
  const content = useMemo(() => ({
    node: <ExercisePreviewContent workout={workout} title={title} minutes={minutes} poster={poster} memos={memos} description={description} />,
  }), [workout, title, minutes, poster, memos, description]);
  const preview = useRowPreview({ content,
    onOpen: () => logger.sampled('preview_open', { sessionId: linked?.sessionId ?? null }, { maxPerMinute: 20 }) });

  const onPosterClick = event => {
    if (!isCoarsePointer()) return;
    event.preventDefault();
    event.stopPropagation();
    preview.onArtworkClick(event);
  };
  const Row = href ? 'a' : 'div';
  // Unlinked (a Strava-only workout, or the index not loaded) still takes
  // keyboard focus: time and heart rate live only in the card.
  const rowProps = href ? { href, onClick: () => logger.info('session_open', { sessionId: linked.sessionId }) } : { tabIndex: 0 };
  return <Row className="health-exercise" {...rowProps} {...preview.focusProps} {...preview.targetProps}>
    <span className="health-exercise__identity">
      <span className="health-exercise__art" data-row-preview-toggle="" onClick={onPosterClick}>
        {poster ? <img src={poster} alt="" loading="lazy"
          onError={() => { setBrokenPoster(poster); logger.debug('poster_unavailable', { sessionId: linked.sessionId }); }} />
          : <IconBarbell size={18} aria-hidden="true" />}
      </span>
      <span className="health-exercise__text">
        <span className="health-exercise__title">{title}</span>
        {memos[0] ? <span className="health-exercise__memo"><IconMicrophone size={12} aria-label="Voice memo" />“{memos[0]}”</span>
          : description ? <span className="health-exercise__description">{description}</span> : null}
      </span>
    </span>
    <span className="health-exercise__minutes">{minutes > 0 ? `${Math.round(minutes)} min` : ''}
      {pulse && <span className="health-exercise__pulse" title={pulseLabel(pulse)} aria-label={pulseLabel(pulse)} role="img">
        <PulseMark pulse={pulse} min={pulse.low} max={pulse.high} horizontal />
        {Math.round(pulse.mean)} bpm
      </span>}
    </span>
    <span className="health-row__kcal health-exercise__kcal" title={workout.estimated ? ESTIMATE_NOTE : undefined}>
      {credit(workout)}<small> kcal</small></span>
  </Row>;
}

const shortDate = iso => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function ExerciseTrend({ date, selected = date, recent, minutes }) {
  const { metric, picker, data, query } = useExerciseMetric(date);
  const pulse = metric === 'heartRate';
  const days = Array.from({ length: 30 }, (_, i) => {
    const iso = addCalendarDays(date, i - 29);
    const value = metric === 'minutes'
      ? (iso === selected && minutes != null ? minutes : recent.byDate.get(iso)?.exerciseMinutes)
      : data?.recent.at(i - 30)?.[metric];
    return { iso, value };
  });
  const known = days.map(day => day.value).filter(value => value != null);
  const active = known.filter(value => pulse || value > 0);
  const peak = Math.max(1, ...active.map(v => pulse ? v.high ?? v.mean : v));
  const min = pulse ? Math.min(...active.map(v => v.low ?? v.mean)) : 0;
  const loading = (query ?? recent).loading;
  const available = known.length > (metric === 'minutes' ? 1 : 0);
  return <div className="health-exercise-trend" aria-busy={loading}>
    <div className="health-exercise-trend__caption">
      <span>{picker} · 30 days</span>
      {query?.error && <UnstyledButton className="health-exercise__retry" onClick={query.reload}>Retry</UnstyledButton>}
      <span className="health-exercise-trend__value" role="status">
        {query?.error ? 'History unavailable'
          : available ? <>{active.length} active {active.length === 1 ? 'day' : 'days'} · <strong>{exerciseSummary(known, metric)}</strong></>
          : loading ? <SkeletonText width="16ch" /> : metric === 'minutes' ? 'History unavailable' : 'No readings'}
      </span>
    </div>
    <div className="health-exercise-trend__bars" role="img"
      aria-label={known.length + ' of 30 days with recorded ' + (metric === 'minutes' ? 'duration' : pulse ? 'heart rate' : metric) + ', ending ' + date}>
      {days.map(({ iso, value }) => <span key={iso}
        title={iso + ' · ' + (value == null ? (metric === 'minutes' ? 'Duration unavailable' : 'No reading')
          : pulse ? pulseLabel(value) : formatExercise(value, metric))}
        data-selected={iso === selected || undefined} data-active={value > 0 || undefined}
        style={{ height: value == null ? 0 : pulse ? '100%' : Math.max(5, value / peak * 100) + '%' }}>
        {pulse && value && <PulseMark pulse={value} min={min} max={peak} />}
      </span>)}
    </div>
    <div className="health-exercise-trend__dates">
      <time dateTime={days[0].iso}>{shortDate(days[0].iso)}</time>
      <span>{known.length > 1 && known.length < 30 && known.length + '/30 days available'}</span>
      <time dateTime={date}>{shortDate(date)}</time>
    </div>
  </div>;
}

export function ExerciseSection({ trend, date, sessions, active = true, recent, loading, unavailable }) {
  // One lightweight day index supplies verified links and program artwork.
  // Nutrition's workout ledger remains the authority for calorie credit.
  // Asked again when a new home session reaches the ledger (a workout that
  // ended after the page loaded), not on every budget poll.
  const metric = useState('minutes');
  const linkIds = sessions.map(workout => workout.homeSessionId).filter(Boolean).join(',');
  const details = useApiResource(date && linkIds ? `api/v1/fitness/sessions?date=${encodeURIComponent(date)}` : null,
    { enabled: active, swr: true, deps: [linkIds], label: 'Workout details', logger });
  const homeSessions = details.data?.sessions || [];
  const minutes = exerciseMinutes(sessions);
  return <section className="health-workouts" aria-busy={loading}>
    <header>
      <h4 aria-label="Exercise">Exercise
        {date && <time dateTime={date}>{shortDate(date)}</time>}
      </h4>
      {sessions.length > 1 && <span>{minutes != null && minutes + ' min · '}+{Math.round(sumCounted(sessions, 'calories'))} kcal</span>}
      {!sessions.length && <span className="health-workouts__empty">
        {loading ? 'Loading exercise…' : unavailable ? 'Exercise unavailable' : 'No exercise logged'}
      </span>}
    </header>
    <div className="health-workouts__list">
      {sessions.map((workout, index) => <ExerciseRow key={workout.id ?? `${date}-${index}`} workout={workout}
      linked={homeSessions.find(session => workout.homeSessionId && (String(session.sessionId) === String(workout.homeSessionId)
        || session.segments?.some(segment => String(segment.sessionId) === String(workout.homeSessionId))))} />)}
    </div>
    {details.error ? <UnstyledButton className="health-exercise__retry" onClick={details.reload}>Workout details unavailable · Retry</UnstyledButton> : null}
    <ExerciseMetric.Provider value={metric}>
      {trend ?? (recent && <ExerciseTrend date={recent.to ?? date} selected={date} recent={recent} minutes={unavailable || loading ? null : minutes} />)}
    </ExerciseMetric.Provider>
  </section>;
}
