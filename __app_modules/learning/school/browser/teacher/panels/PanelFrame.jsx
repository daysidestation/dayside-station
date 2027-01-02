import { useLayoutEffect, useRef, useState } from 'react';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { StateMessage } from "#frontend/lib/ui/states.jsx";
import { DataSlot } from "#frontend/lib/ui";
import { LinesShape } from './shapes.jsx';
import { SchoolButton } from '../../portal/SchoolButton.jsx';

// Only overflowing answers need a keyboard stop. Observe both sides because the
// content can grow (a disclosure) or the available space can change (wrapping).
export function PanelScrollRegion({ title, className, children }) {
  const viewport = useRef(null);
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const node = viewport.current;
    const measure = () => setScrollable(node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={viewport} className={className}
      role={scrollable ? 'region' : undefined} aria-label={scrollable ? title : undefined}
      tabIndex={scrollable ? 0 : undefined}>
      {children}
    </div>
  );
}

/**
 * The one panel wrapper (spec §4.3): renders usePanelFetch's five states the
 * same way everywhere. `unavailableCopy` is the quiet per-panel notice for a
 * feature this install doesn't have; when a tab shows its single lifecycle
 * banner instead, it passes `suppressUnavailable` and the panel goes silent.
 *
 * `alwaysRender` is for panels whose children are a FORM, not fetched
 * content — an editable panel where a 404/empty read still offers its
 * affordances (assignments for an unassigned learner, milestones with none
 * set). State chrome renders above the children; `emptyCopy` is suppressed
 * because the form itself is the empty-state affordance.
 *
 * `placeholder` is the panel's own shape (shapes.jsx), and `count` how many rows
 * it is likely to have. In a stack, reserve keeps the same shape in flow
 * after settlement. Longer answers scroll below the panel heading.
 */
export default function PanelFrame({
  componentId, regionId, title, state, resource, retry = resource?.retry, children, feedback, hideTitle = false,
  emptyCopy = 'Nothing here yet.',
  // The server's own sentence, where a panel has one. Default stays the
  // generic line: most reads cannot say more than that they failed.
  errorCopy = null,
  unavailableCopy = 'Not available on this install.',
  suppressUnavailable = false,
  suppressEmpty = false,
  alwaysRender = false,
  placeholder = LinesShape,
  count,
  reserve = false,
  className = '',
}) {
  // Unavailable is a settled absence, even when a single tab banner replaces its notice.
  const outcome = componentId && regionId
    ? { loading: 'loading', error: 'failed', ok: 'loaded', empty: 'empty', unavailable: 'empty' }[state]
    : null;
  const sources = Array.isArray(resource) ? resource : [resource];
  // useSchoolResource binds retry to the read key. A new learner gets a fresh clock
  // even when the previous learner's request was still loading.
  const scope = sources[0]?.retry;
  const timing = useLoadingRegion(componentId, regionId, outcome, 'api', !placeholder, scope);
  const refresh = !outcome || outcome === 'loading' ? 'cancelled'
    : sources.some(source => source?.refreshing) ? 'loading'
      : sources.some(source => source?.stale && source.error) ? 'failed' : outcome;
  useLoadingRegion(componentId, regionId, refresh, 'refresh', false, scope);

  const suppressed = suppressEmpty && state === 'empty';
  if (suppressed && !reserve) return null;
  const Shape = placeholder ?? LinesShape;
  const body = (
    <>
      {feedback}
      {state === 'loading' && <DataSlot componentId={componentId} regionId={regionId} timing={timing} name={title} outcome="loading" placeholder={placeholder} count={count}
        role="status" aria-label={`Loading ${title}`} />}
      {state === 'error' && (
        <StateMessage state="error" role="alert" className="teacher-panel__error" title={errorCopy ?? <>Couldn&rsquo;t load {title}.</>}>
          {retry && <SchoolButton variant="plain" type="button" className="teacher-panel__retry" onClick={retry}>Retry</SchoolButton>}
        </StateMessage>
      )}
      {state === 'empty' && !alwaysRender && <StateMessage className="teacher-panel__empty" title={emptyCopy} />}
      {state === 'unavailable' && !suppressUnavailable && (
        <StateMessage state="unavailable" className="teacher-panel__empty" title={unavailableCopy} />
      )}
      {(state === 'ok' || (alwaysRender && state !== 'loading' && state !== 'unavailable')) && children}
    </>
  );
  return (
    <section className={`teacher-panel ${className}`.trim()}
      data-state={state} aria-hidden={suppressed || undefined} inert={suppressed ? '' : undefined}>
      <h2 className={hideTitle ? 'teacher-visually-hidden' : 'teacher-panel__title'}>{title}</h2>
      {reserve && state !== 'loading' ? (
        <div className="teacher-panel__space">
          <div className="ds-slot__held" aria-hidden="true" inert=""><Shape count={count} /></div>
          <PanelScrollRegion className="teacher-panel__answer" title={title}><div>{body}</div></PanelScrollRegion>
        </div>
      ) : body}
    </section>
  );
}
